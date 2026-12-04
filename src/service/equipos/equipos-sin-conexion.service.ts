// src/service/equipos/equipos-sin-conexion.service.ts
//
// Equipos cuyo agente de inventario lleva AGENTE_AVISO_DIAS_SIN_CONEXION días (30 por defecto) o más
// sin reportar. Se avisan en el resumen diario de pendientes.
//
// Mismo universo que el dashboard de agentes:
//   - solo PC (GENERICO, NOTEBOOK, ALL_IN_ONE, DESKTOP, CPU, EQUIPO_ARMADO), sin eliminar;
//   - sin dados de baja ni vendidos; tampoco EN_STOCK / EN_RIDS (no están en uso por el cliente);
//   - de empresas activas.
// Además:
//   - solo los que reportaron alguna vez (con lastSeenAt): los que nunca tuvieron agente no entran;
//   - sin los desinstalados con aviso (estadoAgente DESINSTALADO);
//   - sin las empresas de AGENTE_AVISO_EMPRESAS_EXCLUIDAS (IDs separados por coma).

import { prisma } from "../../lib/prisma.js";

const TIPOS_PC = ["GENERICO", "NOTEBOOK", "ALL_IN_ONE", "DESKTOP", "CPU", "EQUIPO_ARMADO"] as const;

const ESTADOS_EXCLUIDOS = ["DADO_DE_BAJA", "VENDIDO", "EN_STOCK", "EN_RIDS"] as const;

const DIAS_POR_DEFECTO = 30;

export type EquipoSinConexion = {
    id: number;
    hostname: string | null;
    serial: string | null;
    marca: string | null;
    modelo: string | null;
    tipo: string;
    estado: string;
    empresaId: number | null;
    empresaNombre: string;
    usuarioActual: string | null;
    agenteVersion: string | null;
    lastSeenAt: Date;
    /** Días completos desde el último reporte. */
    dias: number;
};

/** Días sin reportar desde los que se avisa (AGENTE_AVISO_DIAS_SIN_CONEXION, 30 por defecto). */
export function diasAvisoSinConexion(): number {
    const valor = Number(process.env.AGENTE_AVISO_DIAS_SIN_CONEXION);
    return Number.isInteger(valor) && valor > 0 ? valor : DIAS_POR_DEFECTO;
}

/** IDs de empresa que no se avisan (AGENTE_AVISO_EMPRESAS_EXCLUIDAS="12,34"). */
export function empresasExcluidasAvisoAgente(): number[] {
    return String(process.env.AGENTE_AVISO_EMPRESAS_EXCLUIDAS ?? "")
        .split(/[,;\s]+/)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0);
}

export async function obtenerEquiposSinConexion(): Promise<EquipoSinConexion[]> {
    const dias = diasAvisoSinConexion();
    const limite = new Date(Date.now() - dias * 86_400_000);
    const excluidas = empresasExcluidasAvisoAgente();

    const equipos = await prisma.equipo.findMany({
        where: {
            deletedAt: null,
            lastSeenAt: { not: null, lt: limite },
            estadoAgente: { not: "DESINSTALADO" },
            estado: { notIn: [...ESTADOS_EXCLUIDOS] },
            tipo: { in: [...TIPOS_PC] },
            empresa: { is: { isActive: true } },
            ...(excluidas.length ? { empresaId: { notIn: excluidas } } : {}),
        },
        select: {
            id_equipo: true,
            hostname: true,
            serial: true,
            marca: true,
            modelo: true,
            tipo: true,
            estado: true,
            empresaId: true,
            usuarioActual: true,
            agenteVersion: true,
            lastSeenAt: true,
            empresa: { select: { nombre: true } },
        },
    });

    const ahora = Date.now();

    return equipos
        .map((e) => ({
            id: e.id_equipo,
            hostname: e.hostname,
            serial: e.serial,
            marca: e.marca,
            modelo: e.modelo,
            tipo: String(e.tipo),
            estado: String(e.estado),
            empresaId: e.empresaId,
            empresaNombre: e.empresa?.nombre ?? "Sin empresa",
            usuarioActual: e.usuarioActual,
            agenteVersion: e.agenteVersion,
            lastSeenAt: e.lastSeenAt!,
            dias: Math.floor((ahora - e.lastSeenAt!.getTime()) / 86_400_000),
        }))
        .sort((a, b) => a.empresaNombre.localeCompare(b.empresaNombre, "es") || b.dias - a.dias);
}