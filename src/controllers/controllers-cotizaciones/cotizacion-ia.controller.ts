// src/controllers/controllers-cotizaciones/cotizacion-ia.controller.ts
// POST /cotizaciones/ia/armar  { indicaciones }
// Devuelve una propuesta de ítems; no guarda nada (el técnico la revisa y la agrega).
import type { Request, Response } from "express";

import {
    armarCotizacionIA,
    CotizacionIaLimiteUsuarioError,
    MAX_CHARS_INDICACIONES,
} from "../../service/ia/cotizacion-ia.service.js";
import { IaNoDisponibleError } from "../../service/ia/ia-cliente.service.js";

export async function postArmarCotizacionIA(req: Request, res: Response) {
    const user = (req as any).user;

    if (!user || user.rol === "CLIENTE") {
        return res.status(403).json({ error: "No autorizado." });
    }

    const indicaciones = typeof req.body?.indicaciones === "string" ? req.body.indicaciones.trim() : "";

    if (indicaciones.length < 3) {
        return res.status(400).json({ error: "Escribe qué quieres cotizar." });
    }

    if (indicaciones.length > MAX_CHARS_INDICACIONES) {
        return res.status(400).json({ error: `Las indicaciones no pueden superar ${MAX_CHARS_INDICACIONES} caracteres.` });
    }

    try {
        const resultado = await armarCotizacionIA({
            indicaciones,
            usuarioId: user.id ? Number(user.id) : null,
        });

        return res.json({ data: resultado });
    } catch (error) {
        if (error instanceof CotizacionIaLimiteUsuarioError) {
            return res.status(429).json({ error: error.message });
        }

        if (error instanceof IaNoDisponibleError) {
            return res.status(503).json({ error: error.message });
        }

        console.error("[IA] Cotización: error al armar:", error);
        return res.status(502).json({
            error: error instanceof Error ? `La IA no pudo armar la cotización: ${error.message}` : "La IA no pudo armar la cotización.",
        });
    }
}