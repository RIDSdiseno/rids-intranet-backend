// src/controllers/correos-masivos-programados.controller.ts

/* =========================================================
   CORREOS MASIVOS PROGRAMADOS (mismos roles que el envío inmediato)

   GET    /correos-masivos/programados?estado=PROGRAMADO
   GET    /correos-masivos/programados/:id
   POST   /correos-masivos/programados
   PUT    /correos-masivos/programados/:id               (solo si sigue PROGRAMADO)
   POST   /correos-masivos/programados/:id/cancelar
   POST   /correos-masivos/programados/:id/enviar-ahora
   ========================================================= */

import type {
    NextFunction,
    Request,
    Response,
} from "express";

import {
    actualizarCorreoProgramado,
    cancelarCorreoProgramado,
    crearCorreoProgramado,
    enviarAhoraCorreoProgramado,
    ErrorCorreoProgramado,
    listarCorreosProgramados,
    obtenerCorreoProgramado,
    type CorreoProgramadoInput,
    type UsuarioProgramador,
} from "../service/correos-masivos/correos-masivos-programados.service.js";

function usuario(req: Request): UsuarioProgramador | undefined {
    const u = req.user;

    if (!u) {
        return undefined;
    }

    return {
        id: u.id,
        email: u.email,
    };
}

function idDeRuta(valor: unknown): number {
    const id = Number(valor);

    if (!Number.isInteger(id) || id <= 0) {
        throw new ErrorCorreoProgramado(400, "ID inválido.");
    }

    return id;
}

function manejarError(error: unknown, res: Response, next: NextFunction): void {
    if (error instanceof ErrorCorreoProgramado) {
        res.status(error.status).json({ ok: false, message: error.message });
        return;
    }

    next(error);
}

export async function getCorreosProgramados(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        const estado = typeof req.query.estado === "string" ? req.query.estado : undefined;
        res.json({ ok: true, data: await listarCorreosProgramados({ estado }) });
    } catch (error) {
        manejarError(error, res, next);
    }
}

export async function getCorreoProgramado(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        res.json({ ok: true, data: await obtenerCorreoProgramado(idDeRuta(req.params.id)) });
    } catch (error) {
        manejarError(error, res, next);
    }
}

export async function postCorreoProgramado(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        const data = await crearCorreoProgramado(req.body as CorreoProgramadoInput, usuario(req));
        res.status(201).json({ ok: true, data });
    } catch (error) {
        manejarError(error, res, next);
    }
}

export async function putCorreoProgramado(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        const data = await actualizarCorreoProgramado(idDeRuta(req.params.id), req.body as CorreoProgramadoInput, usuario(req));
        res.json({ ok: true, data });
    } catch (error) {
        manejarError(error, res, next);
    }
}

export async function postCancelarCorreoProgramado(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        res.json({ ok: true, data: await cancelarCorreoProgramado(idDeRuta(req.params.id), usuario(req)) });
    } catch (error) {
        manejarError(error, res, next);
    }
}

export async function postEnviarAhoraCorreoProgramado(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        res.json({ ok: true, data: await enviarAhoraCorreoProgramado(idDeRuta(req.params.id), usuario(req)) });
    } catch (error) {
        manejarError(error, res, next);
    }
}