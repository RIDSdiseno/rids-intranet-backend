// src/controllers/correos-masivos-programados.controller.ts
import { actualizarCorreoProgramado, cancelarCorreoProgramado, crearCorreoProgramado, enviarAhoraCorreoProgramado, ErrorCorreoProgramado, listarCorreosProgramados, obtenerCorreoProgramado, } from "../service/correos-masivos/correos-masivos-programados.service.js";
function usuario(req) {
    const u = req.user;
    if (!u) {
        return undefined;
    }
    return {
        id: u.id,
        email: u.email,
    };
}
function idDeRuta(valor) {
    const id = Number(valor);
    if (!Number.isInteger(id) || id <= 0) {
        throw new ErrorCorreoProgramado(400, "ID inválido.");
    }
    return id;
}
function manejarError(error, res, next) {
    if (error instanceof ErrorCorreoProgramado) {
        res.status(error.status).json({ ok: false, message: error.message });
        return;
    }
    next(error);
}
export async function getCorreosProgramados(req, res, next) {
    try {
        const estado = typeof req.query.estado === "string" ? req.query.estado : undefined;
        res.json({ ok: true, data: await listarCorreosProgramados({ estado }) });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function getCorreoProgramado(req, res, next) {
    try {
        res.json({ ok: true, data: await obtenerCorreoProgramado(idDeRuta(req.params.id)) });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function postCorreoProgramado(req, res, next) {
    try {
        const data = await crearCorreoProgramado(req.body, usuario(req));
        res.status(201).json({ ok: true, data });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function putCorreoProgramado(req, res, next) {
    try {
        const data = await actualizarCorreoProgramado(idDeRuta(req.params.id), req.body, usuario(req));
        res.json({ ok: true, data });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function postCancelarCorreoProgramado(req, res, next) {
    try {
        res.json({ ok: true, data: await cancelarCorreoProgramado(idDeRuta(req.params.id), usuario(req)) });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function postEnviarAhoraCorreoProgramado(req, res, next) {
    try {
        res.json({ ok: true, data: await enviarAhoraCorreoProgramado(idDeRuta(req.params.id), usuario(req)) });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
//# sourceMappingURL=correos-masivos-programados.controller.js.map