// src/controllers/tickets-rids/ticket-ia.controller.ts
// Acciones de IA sobre un ticket (solo roles internos):
//   POST /api/helpdesk/tickets/:id/ia/resumen     → vuelve a generar el resumen ahora
//   POST /api/helpdesk/tickets/:id/ia/es-ticket   → el técnico indica que sí es un ticket (quita la marca)

import type { Request, Response } from "express";

import { prisma } from "../../lib/prisma.js";
import { bus } from "../../lib/events.js";
import { IaNoDisponibleError } from "../../service/ia/ia-cliente.service.js";
import { analizarTicketIA } from "../../service/ia/ticket-ia.service.js";

import {
    MAX_CHARS_INSTRUCCION,
    MAX_CHARS_TEXTO_TECNICO,
    redactarRespuestaTicketIA,
    type ModoRedaccion,
} from "../../service/ia/ticket-redaccion-ia.service.js";

function idTicket(req: Request) {
    const id = Number(req.params.id);
    return Number.isInteger(id) && id > 0 ? id : null;
}

export async function postResumenTicketIA(req: Request, res: Response) {
    const id = idTicket(req);
    if (!id) return res.status(400).json({ ok: false, message: "ID de ticket inválido" });

    try {
        /* Si el ticket entró por correo y nunca se evaluó (lo creó un servidor sin IA, o la IA falló),
           se aprovecha esta llamada para evaluarlo. Si el técnico ya marcó «Sí es un ticket», aiNoTicket es false y no se repite. */
        const previo = await prisma.ticket.findUnique({
            where: { id },
            select: { channel: true, aiNoTicket: true },
        });
        const evaluarNoTicket = String(previo?.channel ?? "") === "EMAIL" && previo?.aiNoTicket == null;

        const data = await analizarTicketIA(id, { evaluarNoTicket, usuarioId: req.user?.id ?? null });

        if (!data) {
            return res.status(404).json({ ok: false, message: "El ticket no existe o no tiene mensajes para resumir." });
        }

        return res.json({ ok: true, data });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (error instanceof IaNoDisponibleError) {
            return res.status(503).json({ ok: false, message });
        }

        console.error(`[IA] Resumen ticket #${id}:`, message);
        return res.status(502).json({ ok: false, message: `No se pudo generar el resumen: ${message}` });
    }
}

export async function postEsTicketIA(req: Request, res: Response) {
    const id = idTicket(req);
    if (!id) return res.status(400).json({ ok: false, message: "ID de ticket inválido" });

    try {
        const data = await prisma.ticket.update({
            where: { id },
            data: { aiNoTicket: false, aiNoTicketTipo: null, aiNoTicketMotivo: null },
            select: { aiSummary: true, aiSummaryAt: true, aiSummaryDetalle: true, aiNoTicket: true, aiNoTicketTipo: true, aiNoTicketMotivo: true },
        });

        bus.emit("ticket.updated", { ticketId: id });

        return res.json({ ok: true, data });
    } catch (error) {
        console.error(`[IA] Marcar ticket #${id} como ticket:`, error);
        return res.status(500).json({ ok: false, message: "No se pudo actualizar el ticket." });
    }
}

/** Redacciones con IA por usuario en 24 h (IA_MAX_REDACCION_USUARIO_DIA, por defecto 60). */
function maxRedaccionUsuario() {
    return Number(process.env.IA_MAX_REDACCION_USUARIO_DIA ?? 60) || 60;
}

async function redaccionesUsuario24h(usuarioId: number) {
    return prisma.iaLlamada.count({
        where: {
            modulo: "TICKET_REDACCION",
            usuarioId,
            ok: true,
            createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
    });
}

/* POST /api/helpdesk/tickets/:id/ia/redactar  { modo: SUGERIR | MEJORAR | INDICACIONES, texto?, instruccion? } */
export async function postRedactarTicketIA(req: Request, res: Response) {
    const id = idTicket(req);
    if (!id) return res.status(400).json({ ok: false, message: "ID de ticket inválido" });

    const body = (req.body ?? {}) as { modo?: unknown; texto?: unknown; instruccion?: unknown };
    const modo = String(body.modo ?? "") as ModoRedaccion;
    const texto = typeof body.texto === "string" ? body.texto : "";
    const instruccion = typeof body.instruccion === "string" ? body.instruccion.trim() : "";

    if (!["SUGERIR", "MEJORAR", "INDICACIONES"].includes(modo)) {
        return res.status(400).json({ ok: false, message: "Modo inválido." });
    }
    if (modo === "MEJORAR" && !texto.trim()) {
        return res.status(400).json({ ok: false, message: "No hay texto para mejorar." });
    }
    if (modo === "INDICACIONES" && !instruccion) {
        return res.status(400).json({ ok: false, message: "Escribe la indicación." });
    }
    if (texto.length > MAX_CHARS_TEXTO_TECNICO || instruccion.length > MAX_CHARS_INSTRUCCION) {
        return res.status(400).json({ ok: false, message: "El texto es demasiado largo." });
    }

    const usuarioId = req.user?.id ?? null;
    const maximo = maxRedaccionUsuario();
    const usadas = usuarioId ? await redaccionesUsuario24h(usuarioId) : 0;

    if (usuarioId && usadas >= maximo) {
        return res.status(429).json({
            ok: false,
            message: `Llegaste al límite de ${maximo} redacciones con IA en 24 horas. Podrás volver a usarla más tarde.`,
        });
    }

    try {
        const resultado = await redactarRespuestaTicketIA({ ticketId: id, modo, texto, instruccion, usuarioId: req.user?.id ?? null });

        if (resultado === null) return res.status(404).json({ ok: false, message: "Ticket no encontrado." });

        return res.json({
            ok: true,
            data: {
                texto: resultado.texto,
                basadaEn: resultado.basadaEn,
                restantes: usuarioId ? Math.max(0, maximo - usadas - 1) : null,
            },
        });

    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (error instanceof IaNoDisponibleError) return res.status(503).json({ ok: false, message });

        console.error(`[IA] Redacción ticket #${id}:`, message);
        return res.status(502).json({ ok: false, message: `No se pudo generar el texto: ${message}` });
    }
}