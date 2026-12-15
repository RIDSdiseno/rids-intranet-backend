// src/service/baseapi/finanzas/finanzas-dashboard.service.ts
import { prisma } from "../../../lib/prisma.js";

import {
    anotarDocumentosCobranza,
    type EmpresaKey,
} from "../cobranza/cobranza-estado.service.js";

import {
    obtenerAnalisisClientesFinanzas,
} from "./finanzas-clientes.service.js";

/* =========================================================
   TIPOS
========================================================= */

type MesDashboard = {
    mes: number;
    label: string;

    // Ventas
    facturadoBruto: number;
    facturadoNeto: number;
    documentosVentas: number;

    // Compras
    comprasBruto: number;
    comprasNeto: number;
    documentosCompras: number;

    // Pagos / cobranza
    pagado: number;
    documentosPagados: number;

    porVencer: number;
    documentosPorVencer: number;

    vencido: number;
    documentosVencidos: number;

    recordatorios: number;

    // IVA (estimación F29 desde el RCV)
    ivaDebito: number;            // «Monto IVA» de ventas (NC restan)
    ivaCredito: number;           // «Monto IVA Recuperable» de compras registradas (NC restan)
    ivaNoRecuperable: number;     // «Monto Iva No Recuperable» (informativo, no es crédito)
    ivaRemanenteAnterior: number; // remanente que viene del mes anterior (dentro del año)
    ivaAPagar: number;            // débito − crédito − remanente anterior, si es positivo
    ivaRemanente: number;         // crédito que sobra y pasa al mes siguiente
};

type FinanzasResumen = {
    montoFacturado: number;
    totalDocumentos: number;

    montoCompras: number;
    totalDocumentosCompras: number;

    montoPorVencer: number;
    documentosPorVencer: number;

    montoVencido: number;
    documentosVencidos: number;

    montoPagado: number;
    documentosPagados: number;

    recordatoriosEnviados: number;

    ivaDebito: number;
    ivaCredito: number;
    ivaAPagar: number;     // suma del IVA a pagar de los meses
    ivaRemanente: number;  // remanente al último mes con datos
};

function seleccionarCachesMensuales<
    T extends {
        mes: string | null;
        tipo: string;
        data: any;
        updatedAt: Date;
    }
>(
    caches: T[],
    tipoPreferido: string,
    tipoRcv: "ventas" | "compras"
): T[] {
    const cachePorMes =
        new Map<
            string,
            T
        >();

    for (
        const cache
        of caches
    ) {
        const mes =
            String(
                cache.mes ??
                ""
            )
                .padStart(
                    2,
                    "0"
                );

        if (!mes) {
            continue;
        }

        const existente =
            cachePorMes.get(
                mes
            );

        if (
            !existente
        ) {
            cachePorMes.set(
                mes,
                cache
            );

            continue;
        }

        const prioridadActual =
            cache.tipo ===
                tipoPreferido
                ? 2
                : 1;

        const prioridadExistente =
            existente.tipo ===
                tipoPreferido
                ? 2
                : 1;

        if (
            prioridadActual >
            prioridadExistente
        ) {
            cachePorMes.set(
                mes,
                cache
            );

            continue;
        }

        if (
            prioridadActual ===
            prioridadExistente &&
            cache.updatedAt >
            existente.updatedAt
        ) {
            cachePorMes.set(
                mes,
                cache
            );
        }
    }

    return Array.from(
        cachePorMes.values()
    )
        .filter(
            (
                cache
            ) =>
                getDocumentosRcv(
                    cache.data,
                    tipoRcv
                ).length >
                0
        )
        .sort(
            (
                a,
                b
            ) =>
                Number(a.mes) -
                Number(b.mes)
        );
}

const MESES = [
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
];

/* =========================================================
   HELPERS
========================================================= */

function toNumber(
    value: unknown
): number {
    if (
        typeof value === "number" &&
        Number.isFinite(value)
    ) {
        return value;
    }

    const normalized =
        String(value ?? "")
            .replace(/\./g, "")
            .replace(/,/g, ".")
            .replace(/[^\d.-]/g, "");

    const n =
        Number(normalized);

    return Number.isFinite(n)
        ? n
        : 0;
}

function getDocumentosRcv(
    data: any,
    tipo: "ventas" | "compras"
): any[] {
    if (
        Array.isArray(data)
    ) {
        return data;
    }

    if (
        tipo === "ventas"
    ) {
        if (
            Array.isArray(
                data?.detalleVentas
            )
        ) {
            return data.detalleVentas;
        }

        if (
            Array.isArray(
                data?.ventas
            )
        ) {
            return data.ventas;
        }
    }

    if (
        tipo === "compras"
    ) {
        if (
            Array.isArray(
                data?.detalleCompras
            )
        ) {
            return data.detalleCompras;
        }

        if (
            Array.isArray(
                data?.compras
            )
        ) {
            return data.compras;
        }
    }

    if (
        Array.isArray(
            data?.documentos
        )
    ) {
        return data.documentos;
    }

    if (
        Array.isArray(
            data?.data?.datos
        )
    ) {
        return data.data.datos;
    }

    return [];
}

function getMontoTotal(
    doc: any
): number {
    return toNumber(
        doc?.["Monto total"] ??
        doc?.["Monto Total"] ??
        doc?.montoTotal ??
        0
    );
}

function getMontoNeto(
    doc: any
): number {
    return toNumber(
        doc?.["Monto Neto"] ??
        doc?.montoNeto ??
        0
    );
}

function getTipoDte(
    doc: any
): number {
    return toNumber(
        doc?.tipoDTE ??
        doc?.tipoDte ??
        doc?.["Tipo DTE"] ??
        doc?.["Tipo Doc"] ??
        0
    );
}

// Campos del RCV (BaseAPI), verificados el 15-12-2026 en SiiApiCache.
function getMontoIvaVenta(
    doc: any
): number {
    return toNumber(
        doc?.["Monto IVA"] ??
        0
    );
}

function getIvaRecuperableCompra(
    doc: any
): number {
    return toNumber(
        doc?.["Monto IVA Recuperable"] ??
        0
    );
}

function getIvaNoRecuperableCompra(
    doc: any
): number {
    return toNumber(
        doc?.["Monto Iva No Recuperable"] ??
        0
    );
}

function esNotaCredito(
    doc: any
): boolean {
    return getTipoDte(
        doc
    ) === 61;
}

function getSignoContableDte(
    doc: any
): 1 | -1 {
    return esNotaCredito(
        doc
    )
        ? -1
        : 1;
}

/* =========================================================
   DASHBOARD
========================================================= */

export async function obtenerDashboardFinanzas(
    params: {
        empresaKey: EmpresaKey;
        ano: number;
    }
) {
    const {
        empresaKey,
        ano,
    } = params;

    const analisisClientes =
        await obtenerAnalisisClientesFinanzas({
            empresaKey,
            ano,
        });

    /*
     * =====================================================
     * 1. Leer cache RCV del año
     * =====================================================
     */

    const caches =
        await prisma.siiApiCache.findMany({
            where: {
                empresaKey,

                tipo: {
                    in: [
                        "ventas",
                        "baseapi-rcv-ventas",
                    ],
                },

                ano:
                    String(ano),
            },

            select: {
                mes:
                    true,

                tipo:
                    true,

                data:
                    true,

                updatedAt:
                    true,
            },

            orderBy: {
                mes:
                    "asc",
            },
        });

    const cachesCompras =
        await prisma.siiApiCache.findMany({
            where: {
                empresaKey,

                tipo: {
                    in: [
                        "compras",
                        "baseapi-rcv-compras",
                    ],
                },

                ano:
                    String(ano),
            },

            select: {
                mes:
                    true,

                tipo:
                    true,

                data:
                    true,

                updatedAt:
                    true,
            },

            orderBy: {
                mes:
                    "asc",
            },
        });

    const cachesComprasMensuales =
        seleccionarCachesMensuales(
            cachesCompras,
            "baseapi-rcv-compras",
            "compras"
        );

    /*
 * =====================================================
 * Normalizar cache:
 * mantener solamente el registro más reciente
 * de cada mes.
 *
 * Esto evita duplicar documentos cuando existen
 * caches históricos con tipos:
 *
 * - ventas
 * - baseapi-rcv-ventas
 * =====================================================
 */

    const cachePorMes =
        new Map<
            string,
            (typeof caches)[number]
        >();

    for (
        const cache
        of caches
    ) {
        const mes =
            String(
                cache.mes ??
                ""
            )
                .padStart(
                    2,
                    "0"
                );

        if (!mes) {
            continue;
        }

        const existente =
            cachePorMes.get(
                mes
            );

        /*
         * Primer registro del mes.
         */
        if (
            !existente
        ) {
            cachePorMes.set(
                mes,
                cache
            );

            continue;
        }

        /*
         * =====================================================
         * Prioridad de fuente:
         *
         * 1. baseapi-rcv-ventas
         * 2. ventas
         *
         * Solo comparamos updatedAt cuando ambos registros
         * pertenecen al mismo tipo.
         * =====================================================
         */

        const prioridadActual =
            cache.tipo ===
                "baseapi-rcv-ventas"
                ? 2
                : 1;

        const prioridadExistente =
            existente.tipo ===
                "baseapi-rcv-ventas"
                ? 2
                : 1;

        if (
            prioridadActual >
            prioridadExistente
        ) {
            cachePorMes.set(
                mes,
                cache
            );

            continue;
        }

        if (
            prioridadActual ===
            prioridadExistente &&
            cache.updatedAt >
            existente.updatedAt
        ) {
            cachePorMes.set(
                mes,
                cache
            );
        }
    }

    const cachesMensuales =
        Array.from(
            cachePorMes.values()
        ).sort(
            (
                a,
                b
            ) =>
                Number(a.mes) -
                Number(b.mes)
        );

    const cachesMensualesConDatos =
        cachesMensuales.filter(
            (
                cache
            ) =>
                getDocumentosRcv(
                    cache.data,
                    "ventas"
                ).length >
                0
        );

    /*
     * =====================================================
     * 2. Leer conciliaciones del año
     * =====================================================
     */

    const desde =
        new Date(
            `${ano}-01-01T00:00:00.000Z`
        );

    const hasta =
        new Date(
            `${ano + 1}-01-01T00:00:00.000Z`
        );

    const conciliaciones =
        await prisma.rcvConciliacion.findMany({
            where: {
                empresaKey,

                tipoRcv:
                    "ventas",

                estadoConciliacion:
                    "CONCILIADA",

                conciliadoAt: {
                    gte:
                        desde,

                    lt:
                        hasta,
                },
            },

            select: {
                montoTotal:
                    true,

                conciliadoAt:
                    true,
            },
        });

    /*
     * =====================================================
     * 3. Recordatorios enviados del año
     * =====================================================
     */

    const recordatorios =
        await prisma.rcvRecordatorioEnvio.findMany({
            where: {
                empresaKey,

                tipoRcv:
                    "ventas",

                estado:
                    "ENVIADO",

                enviadoAt: {
                    gte:
                        desde,

                    lt:
                        hasta,
                },
            },

            select: {
                enviadoAt:
                    true,

                montoTotal:
                    true,
            },
        });

    /*
     * =====================================================
     * 4. Crear estructura mensual
     * =====================================================
     */

    const meses:
        MesDashboard[] =
        Array.from(
            {
                length:
                    12,
            },
            (
                _,
                index
            ) => ({
                mes:
                    index +
                    1,

                label:
                    MESES[index] ??
                    String(
                        index +
                        1
                    ),

                facturadoBruto:
                    0,

                facturadoNeto:
                    0,

                documentosVentas:
                    0,

                pagado:
                    0,

                documentosPagados:
                    0,

                porVencer:
                    0,

                documentosPorVencer:
                    0,

                vencido:
                    0,

                documentosVencidos:
                    0,

                recordatorios:
                    0,

                comprasBruto:
                    0,

                comprasNeto:
                    0,

                documentosCompras:
                    0,

                ivaDebito: 0,
                ivaCredito: 0,
                ivaNoRecuperable: 0,
                ivaRemanenteAnterior: 0,
                ivaAPagar: 0,
                ivaRemanente: 0,
            })
        );

    /*
     * =====================================================
     * 5. Procesar documentos RCV
     * =====================================================
     */

    for (
        const cache
        of cachesMensualesConDatos
    ) {
        const mesNumero =
            Number(
                cache.mes
            );

        if (
            !Number.isFinite(
                mesNumero
            ) ||
            mesNumero <
            1 ||
            mesNumero >
            12
        ) {
            continue;
        }

        const documentos =
            getDocumentosRcv(
                cache.data,
                "ventas"
            );

        if (
            documentos.length ===
            0
        ) {
            continue;
        }

        /*
         * Agregamos empresaOrigen para que
         * anotarDocumentosCobranza resuelva
         * correctamente las fuentes.
         */
        const documentosConOrigen =
            documentos.map(
                (
                    doc
                ) => ({
                    ...doc,

                    empresaOrigen:
                        empresaKey,
                })
            );

        const documentosAnotados =
            await anotarDocumentosCobranza(
                documentosConOrigen,
                "ventas",
                empresaKey
            );

        const bucket =
            meses[
            mesNumero -
            1
            ];

        if (
            !bucket
        ) {
            continue;
        }

        for (
            const doc
            of documentosAnotados
        ) {
            const total =
                getMontoTotal(
                    doc
                );

            const neto =
                getMontoNeto(
                    doc
                );

            const signo =
                getSignoContableDte(
                    doc
                );

            bucket.facturadoBruto +=
                total * signo;

            bucket.facturadoNeto +=
                neto * signo;

            bucket.ivaDebito +=
                getMontoIvaVenta(doc) * signo;

            bucket.documentosVentas +=
                1;

            const estado =
                String(
                    doc
                        ?.estadoPago ??
                    ""
                )
                    .trim()
                    .toUpperCase();

            if (
                esNotaCredito(doc)
            ) {
                continue;
            }

            if (
                estado ===
                "VENCIDA"
            ) {
                bucket.vencido +=
                    total;

                bucket.documentosVencidos +=
                    1;
            } else if (
                estado ===
                "PENDIENTE"
            ) {
                bucket.porVencer +=
                    total;

                bucket.documentosPorVencer +=
                    1;
            }
        }
    }

    /*
 * =====================================================
 * Procesar compras RCV
 * =====================================================
 */

    for (
        const cache
        of cachesComprasMensuales
    ) {
        const mesNumero =
            Number(
                cache.mes
            );

        if (
            !Number.isFinite(
                mesNumero
            ) ||
            mesNumero < 1 ||
            mesNumero > 12
        ) {
            continue;
        }

        const documentos =
            getDocumentosRcv(
                cache.data,
                "compras"
            );

        if (
            documentos.length ===
            0
        ) {
            continue;
        }

        const bucket =
            meses[
            mesNumero -
            1
            ];

        if (
            !bucket
        ) {
            continue;
        }

        for (
            const doc
            of documentos
        ) {
            const total =
                getMontoTotal(
                    doc
                );

            const neto =
                getMontoNeto(
                    doc
                );

            const signo =
                getSignoContableDte(
                    doc
                );

            bucket.comprasBruto +=
                total * signo;

            bucket.comprasNeto +=
                neto * signo;

            bucket.ivaCredito +=
                getIvaRecuperableCompra(doc) * signo;

            bucket.ivaNoRecuperable +=
                getIvaNoRecuperableCompra(doc) * signo;

            bucket.documentosCompras +=
                1;
        }
    }

    /*
     * =====================================================
     * 6. Pagos conciliados por mes
     * =====================================================
     */

    for (
        const conciliacion
        of conciliaciones
    ) {
        if (
            !conciliacion
                .conciliadoAt
        ) {
            continue;
        }

        const month =
            conciliacion
                .conciliadoAt
                .getUTCMonth();

        const bucket =
            meses[
            month
            ];

        if (
            !bucket
        ) {
            continue;
        }

        bucket.pagado +=
            conciliacion
                .montoTotal;

        bucket.documentosPagados +=
            1;
    }

    /*
     * =====================================================
     * 7. Recordatorios por mes
     * =====================================================
     */

    for (
        const recordatorio
        of recordatorios
    ) {
        if (
            !recordatorio
                .enviadoAt
        ) {
            continue;
        }

        const month =
            recordatorio
                .enviadoAt
                .getUTCMonth();

        const bucket =
            meses[
            month
            ];

        if (
            !bucket
        ) {
            continue;
        }

        bucket.recordatorios +=
            1;
    }

    /*
     * =====================================================
     * 7b. IVA: débito − crédito con arrastre del remanente
     * dentro del año (sin reajuste UTM ni remanente del
     * año anterior, ni PPM / retenciones).
     * =====================================================
     */

    const mesesConDatosIva =
        new Set<number>([
            ...cachesMensualesConDatos.map((c) => Number(c.mes)),
            ...cachesComprasMensuales.map((c) => Number(c.mes)),
        ]);

    let ivaRemanente = 0;
    let ivaRemanenteFinal = 0;

    for (const m of meses) {
        m.ivaDebito = Math.round(m.ivaDebito);
        m.ivaCredito = Math.round(m.ivaCredito);
        m.ivaNoRecuperable = Math.round(m.ivaNoRecuperable);

        m.ivaRemanenteAnterior = ivaRemanente;

        const saldo =
            m.ivaDebito -
            m.ivaCredito -
            ivaRemanente;

        m.ivaAPagar = saldo > 0 ? saldo : 0;
        ivaRemanente = saldo < 0 ? -saldo : 0;
        m.ivaRemanente = ivaRemanente;

        if (mesesConDatosIva.has(m.mes)) {
            ivaRemanenteFinal = ivaRemanente;
        }
    }

    /*
     * =====================================================
     * 8. Totales
     * =====================================================
     */

    const resumen:
        FinanzasResumen =
        meses.reduce(
            (
                acc,
                item
            ) => {
                acc.montoFacturado +=
                    item.facturadoBruto;

                acc.montoCompras +=
                    item.comprasBruto;

                acc.totalDocumentosCompras +=
                    item.documentosCompras;

                acc.totalDocumentos +=
                    item.documentosPorVencer +
                    item.documentosVencidos +
                    item.documentosPagados;

                acc.montoPorVencer +=
                    item.porVencer;

                acc.documentosPorVencer +=
                    item.documentosPorVencer;

                acc.montoVencido +=
                    item.vencido;

                acc.documentosVencidos +=
                    item.documentosVencidos;

                acc.montoPagado +=
                    item.pagado;

                acc.documentosPagados +=
                    item.documentosPagados;

                acc.recordatoriosEnviados +=
                    item.recordatorios;

                acc.ivaDebito +=
                    item.ivaDebito;

                acc.ivaCredito +=
                    item.ivaCredito;

                acc.ivaAPagar +=
                    item.ivaAPagar;

                return acc;
            },
            {
                montoFacturado:
                    0,

                totalDocumentos:
                    0,

                montoCompras:
                    0,

                totalDocumentosCompras:
                    0,

                montoPorVencer:
                    0,

                documentosPorVencer:
                    0,

                montoVencido:
                    0,

                documentosVencidos:
                    0,

                montoPagado:
                    0,

                documentosPagados:
                    0,

                recordatoriosEnviados:
                    0,

                ivaDebito: 0,
                ivaCredito: 0,
                ivaAPagar: 0,
                ivaRemanente: 0,
            }
        );

    resumen.ivaRemanente =
        ivaRemanenteFinal;

    /*
     * IMPORTANTE:
     * totalDocumentos debe representar documentos RCV,
     * no sumar estados + conciliaciones porque eso
     * podría contar dos veces un documento.
     */

    resumen.totalDocumentos =
        cachesMensualesConDatos.reduce(
            (
                total,
                cache
            ) =>
                total +
                getDocumentosRcv(
                    cache.data,
                    "ventas"
                ).length,
            0
        );

    resumen.totalDocumentosCompras =
        cachesComprasMensuales.reduce(
            (
                total,
                cache
            ) =>
                total +
                getDocumentosRcv(
                    cache.data,
                    "compras"
                ).length,
            0
        );

    const ultimaActualizacion =
        [
            ...cachesMensualesConDatos,
            ...cachesComprasMensuales,
        ]
            .map(
                (
                    cache
                ) =>
                    cache.updatedAt
            )
            .sort(
                (
                    a,
                    b
                ) =>
                    b.getTime() -
                    a.getTime()
            )[0] ??
        null;

    return {
        empresa:
            empresaKey,

        ano,

        resumen,

        meses,

        ultimaActualizacion,

        mesesConCache:
            cachesMensualesConDatos
                .map(
                    (
                        item
                    ) =>
                        item.mes
                )
                .filter(
                    Boolean
                ),

        mesesConCompras:
            cachesComprasMensuales
                .map(
                    (
                        item
                    ) =>
                        item.mes
                )
                .filter(
                    Boolean
                ),

        cacheUtilizado:
            cachesMensualesConDatos.map(
                (
                    item
                ) => ({
                    mes:
                        item.mes,

                    tipo:
                        item.tipo,

                    updatedAt:
                        item.updatedAt,
                })
            ),

        clientes:
            analisisClientes,
    };
}

/* =========================================================
   DETALLE DE IVA DE UN MES (documentos del RCV en caché)
========================================================= */

export type DocumentoIvaVenta = {
    tipoDoc: number;
    folio: string;
    fecha: string;
    rut: string;
    razonSocial: string;
    exento: number;
    neto: number;
    iva: number;          // con signo (las NC restan)
    total: number;
    esNotaCredito: boolean;
};

export type DocumentoIvaCompra = {
    tipoDoc: number;
    tipoCompra: string;
    folio: string;
    fecha: string;
    rut: string;
    razonSocial: string;
    exento: number;
    neto: number;
    ivaRecuperable: number;    // crédito fiscal, con signo
    ivaNoRecuperable: number;
    ivaUsoComun: number;       // informativo (no se suma al crédito)
    total: number;
    esNotaCredito: boolean;
};

const texto = (v: unknown) => String(v ?? "").trim();

export async function obtenerDetalleIvaMes(
    params: {
        empresaKey: EmpresaKey;
        ano: number;
        mes: number;
    }
) {
    const { empresaKey, ano, mes } = params;

    const mesTexto = String(mes).padStart(2, "0");
    const mesesPosibles = [mesTexto, String(mes)];

    const [cachesVentas, cachesCompras] = await Promise.all([
        prisma.siiApiCache.findMany({
            where: {
                empresaKey,
                tipo: { in: ["ventas", "baseapi-rcv-ventas"] },
                ano: String(ano),
                mes: { in: mesesPosibles },
            },
            select: { mes: true, tipo: true, data: true, updatedAt: true },
        }),
        prisma.siiApiCache.findMany({
            where: {
                empresaKey,
                tipo: { in: ["compras", "baseapi-rcv-compras"] },
                ano: String(ano),
                mes: { in: mesesPosibles },
            },
            select: { mes: true, tipo: true, data: true, updatedAt: true },
        }),
    ]);

    // Misma prioridad que el dashboard: BaseAPI primero, luego el más reciente.
    const cacheVentas = seleccionarCachesMensuales(cachesVentas, "baseapi-rcv-ventas", "ventas")[0];
    const cacheCompras = seleccionarCachesMensuales(cachesCompras, "baseapi-rcv-compras", "compras")[0];

    const ventas: DocumentoIvaVenta[] = (cacheVentas ? getDocumentosRcv(cacheVentas.data, "ventas") : []).map(
        (doc: any) => {
            const signo = getSignoContableDte(doc);
            return {
                tipoDoc: getTipoDte(doc),
                folio: texto(doc?.["Folio"]),
                fecha: texto(doc?.["Fecha Docto"]),
                rut: texto(doc?.["Rut cliente"]),
                razonSocial: texto(doc?.["Razon Social"]),
                exento: toNumber(doc?.["Monto Exento"]) * signo,
                neto: getMontoNeto(doc) * signo,
                iva: getMontoIvaVenta(doc) * signo,
                total: getMontoTotal(doc) * signo,
                esNotaCredito: esNotaCredito(doc),
            };
        }
    );

    const compras: DocumentoIvaCompra[] = (cacheCompras ? getDocumentosRcv(cacheCompras.data, "compras") : []).map(
        (doc: any) => {
            const signo = getSignoContableDte(doc);
            return {
                tipoDoc: getTipoDte(doc),
                tipoCompra: texto(doc?.["Tipo Compra"]),
                folio: texto(doc?.["Folio"]),
                fecha: texto(doc?.["Fecha Docto"]),
                rut: texto(doc?.["RUT Proveedor"]),
                razonSocial: texto(doc?.["Razon Social"]),
                exento: toNumber(doc?.["Monto Exento"]) * signo,
                neto: getMontoNeto(doc) * signo,
                ivaRecuperable: getIvaRecuperableCompra(doc) * signo,
                ivaNoRecuperable: getIvaNoRecuperableCompra(doc) * signo,
                ivaUsoComun: toNumber(doc?.["IVA uso Comun"]) * signo,
                total: getMontoTotal(doc) * signo,
                esNotaCredito: esNotaCredito(doc),
            };
        }
    );

    const suma = (lista: number[]) => Math.round(lista.reduce((a, b) => a + b, 0));

    return {
        empresa: empresaKey,
        ano,
        mes,
        ventas,
        compras,
        totales: {
            ivaDebito: suma(ventas.map((d) => d.iva)),
            netoVentas: suma(ventas.map((d) => d.neto)),
            ivaCredito: suma(compras.map((d) => d.ivaRecuperable)),
            ivaNoRecuperable: suma(compras.map((d) => d.ivaNoRecuperable)),
            ivaUsoComun: suma(compras.map((d) => d.ivaUsoComun)),
            netoCompras: suma(compras.map((d) => d.neto)),
        },
        actualizado: {
            ventas: cacheVentas?.updatedAt ?? null,
            compras: cacheCompras?.updatedAt ?? null,
        },
    };
}