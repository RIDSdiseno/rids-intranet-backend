// src/controllers/controllers-agente-inventario/equipo-agent-update.controller.ts
//
// Autoactualización del agente Windows. Lo usa update-agent.ps1 (tarea SYSTEM
// «RIDS Windows Inventory Updater», una vez al día) con el token del equipo:
//   - GET  /equipos/agent/update/manifest?version=X   ¿hay versión nueva para este equipo?
//   - GET  /equipos/agent/update/archivo/:version/:nombre   descarga de un archivo
//   - POST /equipos/agent/update/resultado   resultado (evento en «Eventos agente»)
// La key global no sirve aquí: solo se actualizan equipos con token propio.

import type { Request, Response } from "express";
import { z } from "zod";

import { prisma } from "../../lib/prisma.js";
import { cleanString } from "./equipo-agent.controller.js";
import { autenticarAgente } from "../../service/agente/agente-auth.service.js";
import {
    compararVersiones,
    equipoHabilitadoParaActualizar,
    intervaloEnvioDias,
    manifiestoVersionAgente,
    modoActualizacionAgente,
    rutaArchivoVersionAgente,
    versionObjetivoAgente,
    versionValida,
} from "../../service/agente/agente-update.service.js";

export const TIPO_EVENTO_AGENTE_ACTUALIZADO = "AGENTE_ACTUALIZADO";
export const TIPO_EVENTO_AGENTE_ACTUALIZACION_FALLIDA = "AGENTE_ACTUALIZACION_FALLIDA";

/** Equipo del token, o null (ya respondió 401). */
async function equipoDelToken(req: Request, res: Response): Promise<number | null> {
    const autenticacion = await autenticarAgente(req);

    if (!autenticacion || autenticacion.tipo !== "TOKEN" || !autenticacion.equipoId) {
        res.status(401).json({
            ok: false,
            error: "La actualización del agente requiere el token del equipo.",
        });
        return null;
    }

    return autenticacion.equipoId;
}

export async function manifiestoActualizacionAgente(req: Request, res: Response) {
    try {
        const equipoId = await equipoDelToken(req, res);
        if (equipoId === null) return;

        const versionActual = String(req.query.version ?? "").trim();
        const objetivo = versionObjetivoAgente();
        const modo = modoActualizacionAgente();

        const base = {
            ok: true,
            intervaloEnvioDias: intervaloEnvioDias(),
            modo,
            versionObjetivo: objetivo,
        };

        /* Motivo por el que no corresponde actualizar (null = actualizar) */
        let motivo: string | null = null;
        let archivos: ReturnType<typeof manifiestoVersionAgente> = null;

        if (!objetivo) {
            motivo = "Sin versión objetivo configurada.";
        } else if (!equipoHabilitadoParaActualizar(equipoId)) {
            motivo = `Actualización automática ${modo === "OFF" ? "desactivada" : "en piloto (equipo no incluido)"}.`;
        } else if (!versionValida(versionActual)) {
            motivo = "Versión actual no informada o inválida.";
        } else if (compararVersiones(objetivo, versionActual) <= 0) {
            motivo = "El agente está al día.";
        } else {
            archivos = manifiestoVersionAgente(objetivo);

            if (!archivos || archivos.length === 0) {
                motivo = `La versión ${objetivo} no está publicada en el backend.`;
            }
        }

        if (motivo || !archivos) {
            res.json({ ...base, actualizar: false, motivo });
            return;
        }

        res.json({ ...base, actualizar: true, version: objetivo, archivos });
    } catch (error) {
        console.error("manifiestoActualizacionAgente error:", error);
        res.status(500).json({ ok: false, error: "Error al consultar la actualización" });
    }
}

export async function descargarArchivoActualizacionAgente(req: Request, res: Response) {
    try {
        const equipoId = await equipoDelToken(req, res);
        if (equipoId === null) return;

        const ruta = rutaArchivoVersionAgente(
            String(req.params.version ?? ""),
            String(req.params.nombre ?? "")
        );

        if (!ruta) {
            res.status(404).json({ ok: false, error: "Archivo no publicado" });
            return;
        }

        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Cache-Control", "no-store");
        res.sendFile(ruta);
    } catch (error) {
        console.error("descargarArchivoActualizacionAgente error:", error);
        res.status(500).json({ ok: false, error: "Error al descargar el archivo" });
    }
}

const resultadoSchema = z.object({
    versionAnterior: z.unknown().optional(),
    versionNueva: z.unknown().optional(),
    ok: z.unknown().optional(),
    error: z.unknown().optional(),
});

export async function resultadoActualizacionAgente(req: Request, res: Response) {
    try {
        const equipoId = await equipoDelToken(req, res);
        if (equipoId === null) return;

        const body = resultadoSchema.parse(req.body ?? {});

        const ok = body.ok === true || String(body.ok).toLowerCase() === "true";
        const anterior = cleanString(body.versionAnterior)?.slice(0, 20) ?? null;
        const nueva = cleanString(body.versionNueva)?.slice(0, 20) ?? null;
        const detalle = cleanString(body.error)?.slice(0, 500) ?? null;

        await prisma.equipoAgenteEvento.create({
            data: {
                equipoId,
                tipo: ok ? TIPO_EVENTO_AGENTE_ACTUALIZADO : TIPO_EVENTO_AGENTE_ACTUALIZACION_FALLIDA,
                mensaje: ok
                    ? `Agente actualizado automáticamente de ${anterior ?? "?"} a ${nueva ?? "?"}`
                    : `Falló la actualización automática a ${nueva ?? "?"}${detalle ? `: ${detalle}` : ""}`,
                metadata: {
                    "Versión del agente": { before: anterior, after: ok ? nueva : anterior },
                    ...(detalle ? { Error: { before: null, after: detalle } } : {}),
                },
            },
        });

        /*
         * La versión del equipo se actualiza ahora, sin esperar al próximo inventario
         * (hasta 7 días), para que la ficha y el dashboard de versiones queden al día.
         * Con auditoría: queda en «Historial equipo». Si falla, el evento ya se registró.
         */
        if (ok && versionValida(nueva)) {
            try {
                await prisma.equipo.update({
                    where: { id_equipo: equipoId },
                    data: { agenteVersion: nueva },
                });
            } catch (errorVersion) {
                console.error("resultadoActualizacionAgente: no se pudo actualizar agenteVersion:", errorVersion);
            }
        }

        res.json({ ok: true });
    } catch (error) {
        console.error("resultadoActualizacionAgente error:", error);
        res.status(500).json({ ok: false, error: "Error al registrar el resultado" });
    }
}