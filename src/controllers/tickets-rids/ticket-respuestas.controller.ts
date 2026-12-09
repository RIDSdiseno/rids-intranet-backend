// src/controllers/tickets-rids/ticket-respuestas.controller.ts
// Respuestas guardadas de la mesa de ayuda (textos predefinidos que el técnico inserta en la respuesta
// y que la IA usa como base al sugerir). Cualquier usuario interno las crea, edita y elimina.
//   GET    /api/helpdesk/tickets/respuestas            → listado (activas), las más usadas primero
//   POST   /api/helpdesk/tickets/respuestas            → crear { titulo, categoria?, texto }
//   PATCH  /api/helpdesk/tickets/respuestas/:rid       → editar
//   DELETE /api/helpdesk/tickets/respuestas/:rid       → eliminar (queda inactiva)
//   POST   /api/helpdesk/tickets/respuestas/:rid/uso   → suma un uso (al insertarla a mano)

import type { Request, Response } from "express";

import { prisma } from "../../lib/prisma.js";

export const MAX_CHARS_TITULO_RESPUESTA = 120;
export const MAX_CHARS_CATEGORIA_RESPUESTA = 60;
export const MAX_CHARS_TEXTO_RESPUESTA = 4_000;

function idRespuesta(req: Request) {
    const id = Number(req.params.rid);
    return Number.isInteger(id) && id > 0 ? id : null;
}

/** Valida el cuerpo de crear/editar. Devuelve los datos limpios o el mensaje de error. */
function leerRespuesta(body: unknown): { titulo: string; categoria: string | null; texto: string } | string {
    const b = (body ?? {}) as { titulo?: unknown; categoria?: unknown; texto?: unknown };
    const titulo = typeof b.titulo === "string" ? b.titulo.trim() : "";
    const categoria = typeof b.categoria === "string" ? b.categoria.trim() : "";
    const texto = typeof b.texto === "string" ? b.texto.replace(/\r\n/g, "\n").trim() : "";

    if (!titulo) return "El título es obligatorio.";
    if (!texto) return "El texto de la respuesta es obligatorio.";
    if (titulo.length > MAX_CHARS_TITULO_RESPUESTA) return `El título admite hasta ${MAX_CHARS_TITULO_RESPUESTA} caracteres.`;
    if (categoria.length > MAX_CHARS_CATEGORIA_RESPUESTA) return `La categoría admite hasta ${MAX_CHARS_CATEGORIA_RESPUESTA} caracteres.`;
    if (texto.length > MAX_CHARS_TEXTO_RESPUESTA) return `El texto admite hasta ${MAX_CHARS_TEXTO_RESPUESTA} caracteres.`;

    return { titulo, categoria: categoria || null, texto };
}

export async function listarRespuestasPredefinidas(_req: Request, res: Response) {
    try {
        const filas = await prisma.ticketRespuestaPredefinida.findMany({
            where: { activo: true },
            orderBy: [{ usos: "desc" }, { titulo: "asc" }],
            take: 300,
            select: {
                id: true,
                titulo: true,
                categoria: true,
                texto: true,
                usos: true,
                creadoPorId: true,
                actualizadoPorId: true,
                updatedAt: true,
            },
        });

        const ids = [
            ...new Set(
                filas
                    .flatMap((f) => [f.creadoPorId, f.actualizadoPorId])
                    .filter((x): x is number => typeof x === "number")
            ),
        ];
        const autores = ids.length
            ? await prisma.tecnico.findMany({ where: { id_tecnico: { in: ids } }, select: { id_tecnico: true, nombre: true } })
            : [];
        const nombre = new Map(autores.map((a) => [a.id_tecnico, a.nombre] as const));

        return res.json({
            ok: true,
            data: filas.map((f) => ({
                ...f,
                creadoPorNombre: f.creadoPorId ? nombre.get(f.creadoPorId) ?? null : null,
                actualizadoPorNombre: f.actualizadoPorId ? nombre.get(f.actualizadoPorId) ?? null : null,
            })),
        });
    } catch (error) {
        console.error("[helpdesk] listarRespuestasPredefinidas:", error);
        return res.status(500).json({ ok: false, message: "No se pudieron cargar las respuestas guardadas." });
    }
}

export async function crearRespuestaPredefinida(req: Request, res: Response) {
    const datos = leerRespuesta(req.body);
    if (typeof datos === "string") return res.status(400).json({ ok: false, message: datos });

    try {
        const creada = await prisma.ticketRespuestaPredefinida.create({
            data: { ...datos, creadoPorId: req.user?.id ?? null, actualizadoPorId: req.user?.id ?? null },
        });
        return res.status(201).json({ ok: true, data: creada });
    } catch (error) {
        console.error("[helpdesk] crearRespuestaPredefinida:", error);
        return res.status(500).json({ ok: false, message: "No se pudo guardar la respuesta." });
    }
}

export async function editarRespuestaPredefinida(req: Request, res: Response) {
    const id = idRespuesta(req);
    if (!id) return res.status(400).json({ ok: false, message: "Respuesta inválida." });

    const datos = leerRespuesta(req.body);
    if (typeof datos === "string") return res.status(400).json({ ok: false, message: datos });

    try {
        const { count } = await prisma.ticketRespuestaPredefinida.updateMany({
            where: { id, activo: true },
            data: { ...datos, actualizadoPorId: req.user?.id ?? null },
        });
        if (!count) return res.status(404).json({ ok: false, message: "La respuesta no existe o fue eliminada." });

        const data = await prisma.ticketRespuestaPredefinida.findUnique({ where: { id } });
        return res.json({ ok: true, data });
    } catch (error) {
        console.error("[helpdesk] editarRespuestaPredefinida:", error);
        return res.status(500).json({ ok: false, message: "No se pudo actualizar la respuesta." });
    }
}

export async function eliminarRespuestaPredefinida(req: Request, res: Response) {
    const id = idRespuesta(req);
    if (!id) return res.status(400).json({ ok: false, message: "Respuesta inválida." });

    try {
        const { count } = await prisma.ticketRespuestaPredefinida.updateMany({
            where: { id, activo: true },
            data: { activo: false, actualizadoPorId: req.user?.id ?? null },
        });
        if (!count) return res.status(404).json({ ok: false, message: "La respuesta no existe o ya fue eliminada." });

        return res.json({ ok: true });
    } catch (error) {
        console.error("[helpdesk] eliminarRespuestaPredefinida:", error);
        return res.status(500).json({ ok: false, message: "No se pudo eliminar la respuesta." });
    }
}

export async function usoRespuestaPredefinida(req: Request, res: Response) {
    const id = idRespuesta(req);
    if (!id) return res.status(400).json({ ok: false, message: "Respuesta inválida." });

    try {
        await prisma.ticketRespuestaPredefinida.updateMany({ where: { id, activo: true }, data: { usos: { increment: 1 } } });
        return res.json({ ok: true });
    } catch (error) {
        console.error("[helpdesk] usoRespuestaPredefinida:", error);
        return res.status(500).json({ ok: false, message: "No se pudo registrar el uso." });
    }
}