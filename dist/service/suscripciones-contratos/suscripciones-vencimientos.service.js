// src/service/suscripciones-contratos/suscripciones-vencimientos.service.ts
/* =========================================================
     RESUMEN DE VENCIMIENTOS POR EMPRESA (listado de empresas)
   y lista de la campana / resumen de pendientes.

   Criterio de fechas:
     - fechaRenovacion y fechaTermino se evalúan por separado
     - vencida  = fecha anterior a hoy (Chile)
     - porVencer = hoy .. hoy + mayor umbral (30 días)

   Los avisos por correo de suscripciones se eliminaron (03-12-2026):
   los vencimientos se ven en la campana y en el resumen de pendientes.

   Una sola consulta para todas las empresas.
   ========================================================= */
import { prisma, } from "../../lib/prisma.js";
const DIA_MS = 86_400_000;
const ZONA = "America/Santiago";
const UMBRALES_DEFECTO = [
    0,
    1,
    7,
    15,
    30,
];
/** "YYYY-MM-DD" de hoy en Chile. */
export function hoyChile() {
    return new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        timeZone: ZONA,
    }).format(new Date());
}
/**
 * Días de anticipación, de menor a mayor; el mayor es la ventana
 * de "por vencer". SUSCRIPCIONES_AVISO_DIAS="30,15,7,1,0" (opcional).
 */
function umbralesAviso() {
    const texto = process.env
        .SUSCRIPCIONES_AVISO_DIAS
        ?.trim();
    if (!texto) {
        return UMBRALES_DEFECTO;
    }
    const lista = [
        ...new Set(texto
            .split(/[,;\s]+/)
            .map(Number)
            .filter((n) => Number.isInteger(n) &&
            n >= 0 &&
            n <= 365)),
    ].sort((a, b) => a - b);
    return lista.length > 0
        ? lista
        : UMBRALES_DEFECTO;
}
/** Máximo de ítems por empresa que viajan al front (para el tooltip). */
const MAX_ITEMS = 15;
function msDia(clave) {
    return Date.parse(`${clave}T00:00:00.000Z`);
}
export async function resumenVencimientosEmpresas(empresaIds) {
    const resultado = new Map();
    const ids = [
        ...new Set(empresaIds.filter((id) => Number.isInteger(id) &&
            id > 0)),
    ];
    if (ids.length ===
        0) {
        return resultado;
    }
    const umbrales = umbralesAviso();
    const ventana = umbrales[umbrales.length - 1] ??
        30;
    const msHoy = msDia(hoyChile());
    const hasta = {
        lt: new Date(msHoy +
            (ventana + 1) *
                DIA_MS),
    };
    const suscripciones = await prisma
        .suscripcionContrato
        .findMany({
        where: {
            empresaId: {
                in: ids,
            },
            activo: true,
            OR: [
                {
                    fechaRenovacion: hasta,
                },
                {
                    fechaTermino: hasta,
                },
            ],
        },
        select: {
            id: true,
            empresaId: true,
            productoPlan: true,
            fabricante: true,
            fechaRenovacion: true,
            fechaTermino: true,
            avisosActivos: true,
        },
    });
    const porEmpresa = new Map();
    for (const s of suscripciones) {
        const fechas = [
            [
                "RENOVACION",
                s.fechaRenovacion,
            ],
            [
                "TERMINO",
                s.fechaTermino,
            ],
        ];
        for (const [tipoFecha, fecha,] of fechas) {
            if (!fecha) {
                continue;
            }
            const clave = fecha
                .toISOString()
                .slice(0, 10);
            const dias = Math.round((msDia(clave) -
                msHoy) /
                DIA_MS);
            if (dias >
                ventana) {
                continue;
            }
            const lista = porEmpresa.get(s.empresaId) ??
                [];
            lista.push({
                suscripcionId: s.id,
                productoPlan: s.productoPlan,
                fabricante: s.fabricante,
                tipoFecha,
                fecha: clave,
                dias,
                avisosActivos: s.avisosActivos,
            });
            porEmpresa.set(s.empresaId, lista);
        }
    }
    for (const [empresaId, lista,] of porEmpresa) {
        lista.sort((a, b) => a.dias -
            b.dias);
        const vencidas = lista.filter((v) => v.dias <
            0).length;
        resultado.set(empresaId, {
            vencidas,
            porVencer: lista.length -
                vencidas,
            proxima: lista.find((v) => v.dias >=
                0) ??
                null,
            items: lista.slice(0, MAX_ITEMS),
        });
    }
    return resultado;
}
/** Máximo de suscripciones que viajan a la campana. */
const MAX_SUSCRIPCIONES_CAMPANA = 100;
export async function vencimientosSuscripcionesCampana() {
    const umbrales = umbralesAviso();
    const ventana = umbrales[umbrales.length - 1] ??
        30;
    const msHoy = msDia(hoyChile());
    const hasta = {
        lt: new Date(msHoy +
            (ventana + 1) *
                DIA_MS),
    };
    const suscripciones = await prisma
        .suscripcionContrato
        .findMany({
        where: {
            activo: true,
            empresa: {
                isActive: true,
            },
            OR: [
                {
                    fechaRenovacion: hasta,
                },
                {
                    fechaTermino: hasta,
                },
            ],
        },
        select: {
            id: true,
            empresaId: true,
            productoPlan: true,
            fabricante: true,
            fechaRenovacion: true,
            fechaTermino: true,
            avisosActivos: true,
            empresa: {
                select: {
                    nombre: true,
                },
            },
        },
    });
    const resultado = [];
    for (const s of suscripciones) {
        const fechas = [];
        const candidatas = [
            [
                "RENOVACION",
                s.fechaRenovacion,
            ],
            [
                "TERMINO",
                s.fechaTermino,
            ],
        ];
        for (const [tipoFecha, fecha,] of candidatas) {
            if (!fecha) {
                continue;
            }
            const clave = fecha
                .toISOString()
                .slice(0, 10);
            const dias = Math.round((msDia(clave) -
                msHoy) /
                DIA_MS);
            if (dias >
                ventana) {
                continue;
            }
            fechas.push({
                tipoFecha,
                fecha: clave,
                dias,
            });
        }
        const [masUrgente,] = fechas.sort((a, b) => a.dias -
            b.dias);
        if (!masUrgente) {
            continue;
        }
        resultado.push({
            suscripcionId: s.id,
            empresaId: s.empresaId,
            empresaNombre: s.empresa.nombre,
            productoPlan: s.productoPlan,
            fabricante: s.fabricante,
            avisosActivos: s.avisosActivos,
            dias: masUrgente.dias,
            fechas,
        });
    }
    return resultado
        .sort((a, b) => a.dias -
        b.dias)
        .slice(0, MAX_SUSCRIPCIONES_CAMPANA);
}
//# sourceMappingURL=suscripciones-vencimientos.service.js.map