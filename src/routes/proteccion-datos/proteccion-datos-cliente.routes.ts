// src/routes/proteccion-datos-cliente.routes.ts

import {
    Router,
} from "express";

import {
    getCampaniaCliente,
    getCampaniasCliente,
    getComprobanteConsentimientoCliente,
    getDocumentoConsentimientoCliente,
    getEventosConsentimientoCliente,
} from "../../controllers/controllers-proteccion-datos/proteccion-datos-cliente.controller.js";

import {
    auth,
} from "../../middlewares/auth.js";

import {
    onlyRole,
} from "../../middlewares/roles.js";

/*
 * Portal cliente: consentimientos de las personas de su empresa.
 * Solo lectura y solo rol CLIENTE. Debe montarse ANTES de "/proteccion-datos"
 * (ese router exige un rol interno para todo lo que cuelga de él).
 */
const router =
    Router();

router.use(
    auth(),
    onlyRole(
        "CLIENTE",
    ),
);

router.get(
    "/campanias",
    getCampaniasCliente,
);

router.get(
    "/campanias/:campaniaId",
    getCampaniaCliente,
);

router.get(
    "/campanias/:campaniaId/consentimientos/:consentimientoId/eventos",
    getEventosConsentimientoCliente,
);

router.get(
    "/campanias/:campaniaId/consentimientos/:consentimientoId/documento",
    getDocumentoConsentimientoCliente,
);

router.get(
    "/campanias/:campaniaId/consentimientos/:consentimientoId/comprobante",
    getComprobanteConsentimientoCliente,
);

export default router;