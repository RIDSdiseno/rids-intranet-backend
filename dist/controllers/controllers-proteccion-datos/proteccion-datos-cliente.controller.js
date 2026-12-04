// src/controllers/controllers-proteccion-datos/proteccion-datos-cliente.controller.ts
import { descargarComprobanteCliente, ErrorProteccionDatosCliente, listarCampaniasCliente, listarEventosConsentimientoCliente, obtenerCampaniaCliente, obtenerDocumentoConsentimientoCliente, } from "../../service/proteccion-datos/proteccion-datos-cliente.service.js";
function empresaDelCliente(req) {
    const empresaId = req.user?.empresaId;
    if (!empresaId || !Number.isInteger(empresaId) || empresaId <= 0) {
        throw new ErrorProteccionDatosCliente(403, "Tu usuario no tiene una empresa asociada.");
    }
    return empresaId;
}
function idDeRuta(valor, nombre) {
    const id = Number(valor);
    if (!Number.isInteger(id) || id <= 0) {
        throw new ErrorProteccionDatosCliente(400, `${nombre} inválido.`);
    }
    return id;
}
function manejarError(error, res, next) {
    if (error instanceof ErrorProteccionDatosCliente) {
        res.status(error.status).json({
            ok: false,
            message: error.message,
        });
        return;
    }
    next(error);
}
export async function getCampaniasCliente(req, res, next) {
    try {
        const data = await listarCampaniasCliente(empresaDelCliente(req));
        res.json({ ok: true, data });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function getCampaniaCliente(req, res, next) {
    try {
        const data = await obtenerCampaniaCliente(empresaDelCliente(req), idDeRuta(req.params.campaniaId, "ID de campaña"));
        res.json({ ok: true, data });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function getEventosConsentimientoCliente(req, res, next) {
    try {
        const data = await listarEventosConsentimientoCliente(empresaDelCliente(req), idDeRuta(req.params.campaniaId, "ID de campaña"), idDeRuta(req.params.consentimientoId, "ID de consentimiento"));
        res.json({ ok: true, data });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function getDocumentoConsentimientoCliente(req, res, next) {
    try {
        const data = await obtenerDocumentoConsentimientoCliente(empresaDelCliente(req), idDeRuta(req.params.campaniaId, "ID de campaña"), idDeRuta(req.params.consentimientoId, "ID de consentimiento"));
        res.json({ ok: true, data });
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
export async function getComprobanteConsentimientoCliente(req, res, next) {
    try {
        const { nombreArchivo, pdf } = await descargarComprobanteCliente(empresaDelCliente(req), idDeRuta(req.params.campaniaId, "ID de campaña"), idDeRuta(req.params.consentimientoId, "ID de consentimiento"));
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${nombreArchivo}"`);
        res.setHeader("Cache-Control", "private, no-store");
        res.send(pdf);
    }
    catch (error) {
        manejarError(error, res, next);
    }
}
//# sourceMappingURL=proteccion-datos-cliente.controller.js.map