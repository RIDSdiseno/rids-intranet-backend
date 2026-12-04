// src/service/proteccion-datos/proteccion-datos-cliente.service.ts

/* =========================================================
   PROTECCIÓN DE DATOS · PORTAL CLIENTE (solo lectura)

   El usuario CLIENTE ve los consentimientos de las personas de SU
   empresa (ConsentimientoDatos.empresaId), en campañas ACTIVAS o
   FINALIZADAS. En una campaña con destinatarios de varias empresas
   solo ve los suyos. La empresa sale siempre del token (req.user.empresaId,
   que ya considera X-Empresa-Id en grupos), nunca de la URL ni del body.

   Incluye: estado y fechas, respuestas del formulario, historial de
   eventos (con navegador, SIN IP), documento firmado (snapshot) y el
   comprobante PDF guardado en Supabase.
   ========================================================= */

import {
    EstadoCampaniaProteccionDatos,
    EstadoConsentimientoDatos,
    type Prisma,
} from "@prisma/client";

import {
    prisma,
} from "../../lib/prisma.js";

import {
    PROTECCION_DATOS_DOCUMENTOS_BUCKET,
    supabaseAdmin,
} from "../../lib/supabase/supabase.js";

/* =========================================================
   ERRORES
   ========================================================= */

export class ErrorProteccionDatosCliente extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = "ErrorProteccionDatosCliente";
        this.status = status;
    }
}

const NO_ENCONTRADO = "No se encontró el consentimiento o no pertenece a tu empresa.";

/* =========================================================
   CRITERIOS
   ========================================================= */

/** El cliente no ve borradores ni campañas canceladas. */
const ESTADOS_CAMPANIA_VISIBLES: EstadoCampaniaProteccionDatos[] = [
    EstadoCampaniaProteccionDatos.ACTIVA,
    EstadoCampaniaProteccionDatos.FINALIZADA,
];

const ESTADOS_PENDIENTES: EstadoConsentimientoDatos[] = [
    EstadoConsentimientoDatos.PENDIENTE,
    EstadoConsentimientoDatos.ENVIADO,
    EstadoConsentimientoDatos.ERROR_ENVIO,
];

/** Claves internas que no se muestran en el detalle de los eventos. */
const CLAVES_EVENTO_OCULTAS = new Set([
    "evidenciaPath",
    "error",
    "stack",
]);

function campaniaVisible(
    empresaId: number,
): Prisma.CampaniaProteccionDatosWhereInput {
    return {
        estado: {
            in: ESTADOS_CAMPANIA_VISIBLES,
        },
        destinatarios: {
            some: {
                empresaId,
            },
        },
    };
}

export type ConteoConsentimientosCliente = {
    total: number;
    aceptados: number;
    rechazados: number;
    revocados: number;
    pendientes: number;
    expirados: number;
};

function conteoVacio(): ConteoConsentimientosCliente {
    return {
        total: 0,
        aceptados: 0,
        rechazados: 0,
        revocados: 0,
        pendientes: 0,
        expirados: 0,
    };
}

function sumarEstado(
    conteo: ConteoConsentimientosCliente,
    estado: EstadoConsentimientoDatos,
    cantidad: number,
): void {
    conteo.total += cantidad;

    if (estado === EstadoConsentimientoDatos.ACEPTADO) conteo.aceptados += cantidad;
    else if (estado === EstadoConsentimientoDatos.RECHAZADO) conteo.rechazados += cantidad;
    else if (estado === EstadoConsentimientoDatos.REVOCADO) conteo.revocados += cantidad;
    else if (estado === EstadoConsentimientoDatos.EXPIRADO) conteo.expirados += cantidad;
    else if (ESTADOS_PENDIENTES.includes(estado)) conteo.pendientes += cantidad;
}

/* =========================================================
   CAMPAÑAS
   ========================================================= */

export async function listarCampaniasCliente(
    empresaId: number,
) {
    const campanias =
        await prisma.campaniaProteccionDatos.findMany({
            where: campaniaVisible(empresaId),
            orderBy: [
                { createdAt: "desc" },
                { id: "desc" },
            ],
            select: {
                id: true,
                nombre: true,
                descripcion: true,
                tituloDocumento: true,
                versionDocumento: true,
                estado: true,
                origen: true,
                fechaInicio: true,
                fechaFin: true,
                fechaEnvioInicial: true,
                createdAt: true,
            },
        });

    const conteos = new Map<number, ConteoConsentimientosCliente>();

    if (campanias.length > 0) {
        const filas =
            await prisma.consentimientoDatos.groupBy({
                by: ["campaniaId", "estado"],
                where: {
                    empresaId,
                    campaniaId: {
                        in: campanias.map((c) => c.id),
                    },
                },
                _count: {
                    _all: true,
                },
            });

        for (const fila of filas) {
            const conteo = conteos.get(fila.campaniaId) ?? conteoVacio();
            sumarEstado(conteo, fila.estado, fila._count._all);
            conteos.set(fila.campaniaId, conteo);
        }
    }

    const items =
        campanias.map((campania) => ({
            ...campania,
            conteo: conteos.get(campania.id) ?? conteoVacio(),
        }));

    const resumen = conteoVacio();

    for (const item of items) {
        resumen.total += item.conteo.total;
        resumen.aceptados += item.conteo.aceptados;
        resumen.rechazados += item.conteo.rechazados;
        resumen.revocados += item.conteo.revocados;
        resumen.pendientes += item.conteo.pendientes;
        resumen.expirados += item.conteo.expirados;
    }

    return {
        resumen,
        campanias: items,
    };
}

/* =========================================================
   DETALLE DE UNA CAMPAÑA (solo las personas de la empresa)
   ========================================================= */

export async function obtenerCampaniaCliente(
    empresaId: number,
    campaniaId: number,
) {
    const campania =
        await prisma.campaniaProteccionDatos.findFirst({
            where: {
                id: campaniaId,
                ...campaniaVisible(empresaId),
            },
            select: {
                id: true,
                nombre: true,
                descripcion: true,
                tituloDocumento: true,
                versionDocumento: true,
                estado: true,
                origen: true,
                fechaInicio: true,
                fechaFin: true,
                fechaEnvioInicial: true,
                configuracionConsentimiento: true,
            },
        });

    if (!campania) {
        throw new ErrorProteccionDatosCliente(404, "No se encontró la campaña o no incluye a personas de tu empresa.");
    }

    const filas =
        await prisma.consentimientoDatos.findMany({
            where: {
                campaniaId: campania.id,
                empresaId,
            },
            orderBy: [
                { nombre: "asc" },
                { id: "asc" },
            ],
            select: {
                id: true,
                solicitanteId: true,
                empresaId: true,
                nombre: true,
                email: true,
                empresaNombre: true,
                estado: true,
                fechaEnvio: true,
                fechaAperturaFormulario: true,
                fechaRespuesta: true,
                fechaRevocacion: true,
                aceptado: true,
                versionDocumento: true,
                documentoHash: true,
                respuestaJson: true,
                evidenciaPath: true,
                createdAt: true,
                updatedAt: true,
            },
        });

    const conteo = conteoVacio();

    const destinatarios =
        filas.map(({ evidenciaPath, ...fila }) => {
            sumarEstado(conteo, fila.estado, 1);

            return {
                ...fila,
                /* La ruta interna de Supabase no se expone */
                tieneComprobante: Boolean(evidenciaPath),
            };
        });

    return {
        campania,
        conteo,
        total: destinatarios.length,
        destinatarios,
    };
}

/* =========================================================
   CONSENTIMIENTO DE LA EMPRESA (validación común)
   ========================================================= */

async function buscarConsentimientoCliente(
    empresaId: number,
    campaniaId: number,
    consentimientoId: number,
) {
    const consentimiento =
        await prisma.consentimientoDatos.findFirst({
            where: {
                id: consentimientoId,
                campaniaId,
                empresaId,
                campania: {
                    estado: {
                        in: ESTADOS_CAMPANIA_VISIBLES,
                    },
                },
            },
            select: {
                id: true,
                nombre: true,
                email: true,
                estado: true,
                aceptado: true,
                fechaRespuesta: true,
                fechaRevocacion: true,
                versionDocumento: true,
                documentoHash: true,
                snapshotDocumentoHtml: true,
                evidenciaPath: true,
                campania: {
                    select: {
                        tituloDocumento: true,
                    },
                },
            },
        });

    if (!consentimiento) {
        throw new ErrorProteccionDatosCliente(404, NO_ENCONTRADO);
    }

    return consentimiento;
}

/* =========================================================
   HISTORIAL DE EVENTOS (misma forma que la vista interna)
   ========================================================= */

function limpiarDetalleEvento(
    detalle: Prisma.JsonValue | null,
): Record<string, unknown> | null {
    if (!detalle || typeof detalle !== "object" || Array.isArray(detalle)) {
        return null;
    }

    const limpio: Record<string, unknown> = {};

    for (const [clave, valor] of Object.entries(detalle)) {
        if (!CLAVES_EVENTO_OCULTAS.has(clave)) {
            limpio[clave] = valor;
        }
    }

    return Object.keys(limpio).length > 0 ? limpio : null;
}

export async function listarEventosConsentimientoCliente(
    empresaId: number,
    campaniaId: number,
    consentimientoId: number,
) {
    const consentimiento =
        await buscarConsentimientoCliente(empresaId, campaniaId, consentimientoId);

    const eventos =
        await prisma.consentimientoDatosEvento.findMany({
            where: {
                consentimientoId: consentimiento.id,
            },
            orderBy: [
                { createdAt: "asc" },
                { id: "asc" },
            ],
            select: {
                id: true,
                tipo: true,
                detalle: true,
                userAgent: true,
                createdAt: true,
            },
        });

    return {
        consentimiento: {
            id: consentimiento.id,
            estadoActual: consentimiento.estado,
            aceptadoOriginalmente: consentimiento.aceptado,
            fechaRespuesta: consentimiento.fechaRespuesta,
            fechaRevocacion: consentimiento.fechaRevocacion,
        },
        eventos: eventos.map((evento) => ({
            ...evento,
            /* La IP no se muestra en el portal cliente (mismo formato que la vista interna) */
            ip: null,
            detalle: limpiarDetalleEvento(evento.detalle),
        })),
    };
}

/* =========================================================
   DOCUMENTO FIRMADO (snapshot guardado al enviar)
   ========================================================= */

export async function obtenerDocumentoConsentimientoCliente(
    empresaId: number,
    campaniaId: number,
    consentimientoId: number,
) {
    const consentimiento =
        await buscarConsentimientoCliente(empresaId, campaniaId, consentimientoId);

    return {
        id: consentimiento.id,
        tituloDocumento: consentimiento.campania.tituloDocumento,
        versionDocumento: consentimiento.versionDocumento,
        documentoHash: consentimiento.documentoHash,
        html: consentimiento.snapshotDocumentoHtml,
    };
}

/* =========================================================
   COMPROBANTE PDF (el mismo que recibió la persona)
   ========================================================= */

export async function descargarComprobanteCliente(
    empresaId: number,
    campaniaId: number,
    consentimientoId: number,
): Promise<{ nombreArchivo: string; pdf: Buffer }> {
    const consentimiento =
        await buscarConsentimientoCliente(empresaId, campaniaId, consentimientoId);

    if (!consentimiento.evidenciaPath) {
        throw new ErrorProteccionDatosCliente(404, "Este consentimiento no tiene comprobante de firma.");
    }

    const { data, error } =
        await supabaseAdmin
            .storage
            .from(PROTECCION_DATOS_DOCUMENTOS_BUCKET)
            .download(consentimiento.evidenciaPath);

    if (error || !data) {
        throw new Error(`Supabase: ${error?.message ?? "sin datos"}`);
    }

    const pdf = Buffer.from(await data.arrayBuffer());

    /* comprobantes/<campaña>/<folio>-<archivo>.pdf → <archivo>.pdf */
    const ultimo = consentimiento.evidenciaPath.split("/").pop() ?? "";
    const sinFolio = ultimo.replace(/^\d+-/, "");
    const nombreArchivo =
        /^[\w.\- ]+\.pdf$/i.test(sinFolio)
            ? sinFolio
            : `Comprobante_Firma_${consentimiento.id}.pdf`;

    return {
        nombreArchivo,
        pdf,
    };
}