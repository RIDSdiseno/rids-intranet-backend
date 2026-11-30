// src/controllers/controllers-agente-inventario/equipo-agent-dashboard.controller.ts
import type { Request, Response } from "express";
import type { Prisma } from "@prisma/client";
import { fromZonedTime } from "date-fns-tz";
import { z } from "zod";

import { prisma } from "../../lib/prisma.js";
import {
    calcularHostnamesEmpresas,
    type HostnameControl,
} from "../../service/equipos/hostname-sugerido.service.js";
import {
    estadoAgenteEfectivo,
    horasSinConexionAgente,
} from "../../service/equipos/estado-agente.service.js";
import {
    intervaloEnvioDias,
    modoActualizacionAgente,
} from "../../service/agente/agente-update.service.js";

/* =========================================================
   CONSTANTES
========================================================= */

const INVENTORY_EVENT_TYPES = [
    "INVENTORY_SYNC",
    "INVENTORY_CREATED",
    "REVISION_SOLICITANTE",
] as const;

const CHILE_TIMEZONE = "America/Santiago";

/*
 * Solo estos tipos pueden ejecutar el agente (son PC).
 * GENERICO se incluye porque es el tipo por defecto de los PC
 * creados por el agente o registrados sin tipo.
 */
const TIPOS_PC = new Set<string>([
    "GENERICO",
    "NOTEBOOK",
    "ALL_IN_ONE",
    "DESKTOP",
    "CPU",
    "EQUIPO_ARMADO",
]);

/* Equipos que no están en uso por el cliente: se muestran aparte. */
const ESTADOS_FUERA_OPERACION = new Set<string>([
    "EN_STOCK",
    "EN_RIDS",
]);

type MotivoExclusion = "DADO_DE_BAJA" | "VENDIDO" | "NO_ES_PC";

/** "8.0.0" -> [8, 0, 0]; "1.0.0-mac" -> [1, 0, 0]. null si no se puede leer. */
function parseVersion(version: string | null | undefined): number[] | null {
    const match = String(version ?? "").trim().match(/^v?(\d+(?:\.\d+)*)/i);
    if (!match?.[1]) return null;
    return match[1].split(".").map((parte) => Number(parte));
}

/** true si `actual` es MENOR que `recomendada`. Si no se pueden leer, compara el texto. */
function esVersionAnterior(actual: string, recomendada: string): boolean {
    const a = parseVersion(actual);
    const r = parseVersion(recomendada);

    if (!a || !r) return actual.trim() !== recomendada.trim();

    for (let i = 0; i < Math.max(a.length, r.length); i++) {
        const x = a[i] ?? 0;
        const y = r[i] ?? 0;
        if (x !== y) return x < y;
    }

    return false;
}

function esAgenteMac(
    agenteVersion: string | null,
    sistemaOperativo: string | null | undefined,
): boolean {
    return (
        /mac/i.test(agenteVersion ?? "") ||
        /mac\s?os|darwin/i.test(sistemaOperativo ?? "")
    );
}

const dashboardQuerySchema = z.object({
    year: z.coerce
        .number()
        .int()
        .min(2020)
        .max(2100)
        .optional(),

    month: z.coerce
        .number()
        .int()
        .min(1)
        .max(12)
        .optional(),

    empresaId: z.coerce
        .number()
        .int()
        .positive()
        .optional(),

    search: z.string()
        .trim()
        .max(200)
        .optional(),

    estadoAgente: z.enum([
        "TODOS",
        "ACTIVO",
        "SIN_CONEXION",
        "SIN_AGENTE",
        "DESINSTALADO",
    ]).default("TODOS"),

    estadoOneDrive: z.enum([
        "TODOS",
        "OPERATIVO",
        "NO_INSTALADO",
        "NO_EJECUTANDO",
        "SIN_USUARIO",
        "CON_ADVERTENCIAS",
        "SIN_INFORMACION",
    ]).default("TODOS"),

    saludOneDrive: z.enum([
        "TODOS",
        "ESTABLE",
        "INTERMITENTE",
        "CON_FALLAS",
        "NO_INSTALADO",
        "SIN_DATOS",
    ]).default("TODOS"),

    analizadoMes: z.enum([
        "TODOS",
        "ANALIZADO",
        "NO_ANALIZADO",
    ]).default("TODOS"),
});

type EstadoAgenteCalculado =
    | "ACTIVO"
    | "SIN_CONEXION"
    | "SIN_AGENTE"
    | "DESINSTALADO";

type EstadoOneDriveCalculado =
    | "OPERATIVO"
    | "NO_INSTALADO"
    | "NO_EJECUTANDO"
    | "SIN_USUARIO"
    | "CON_ADVERTENCIAS"
    | "SIN_INFORMACION";

type SaludOneDriveMensual =
    | "ESTABLE"
    | "INTERMITENTE"
    | "CON_FALLAS"
    | "NO_INSTALADO"
    | "SIN_DATOS";

/*
 * Resumen de cobertura mensual agrupado por empresa.
 * Esta información se calcula antes de aplicar los filtros
 * de estado del agente y OneDrive.
 */
type CoberturaEmpresaDashboard = {
    empresaId: number | null;
    nombre: string;
    total: number;
    revisados: number;
    pendientes: number;
    analisis: number;
    porcentaje: number;
};

type AgentEventMetadata = {
    platform?: string | null;
    agenteVersion?: string | null;

    lastBootAt?: string | null;
    uptimeText?: string | null;
    uptimeSeconds?: number | string | null;

    oneDrive?: string | null;
    oneDriveEstado?: string | null;
    oneDriveInstalado?: boolean | string | null;
    oneDriveEnEjecucion?: boolean | string | null;
    oneDriveOperativo?: boolean | string | null;
    oneDriveVersion?: string | null;
    oneDriveUsuario?: string | null;
    oneDriveDetalle?: unknown;

    requiereRevisionSolicitante?: boolean | null;
};

/* =========================================================
   HELPERS GENERALES
========================================================= */

function boolOrNull(value: unknown): boolean | null {
    if (typeof value === "boolean") return value;

    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();

        if (normalized === "true") return true;
        if (normalized === "false") return false;
    }

    return null;
}

function parseEventMetadata(
    metadata: Prisma.JsonValue | null
): AgentEventMetadata {
    if (
        !metadata ||
        typeof metadata !== "object" ||
        Array.isArray(metadata)
    ) {
        return {};
    }

    return metadata as AgentEventMetadata;
}

function getCurrentChileYearMonth() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: CHILE_TIMEZONE,
        year: "numeric",
        month: "2-digit",
    }).formatToParts(new Date());

    const year = Number(
        parts.find((part) => part.type === "year")?.value
    );

    const month = Number(
        parts.find((part) => part.type === "month")?.value
    );

    return {
        year,
        month,
    };
}

function getChileMonthRange(
    year: number,
    month: number
) {
    const nextYear =
        month === 12
            ? year + 1
            : year;

    const nextMonth =
        month === 12
            ? 1
            : month + 1;

    const monthText =
        String(month).padStart(2, "0");

    const nextMonthText =
        String(nextMonth).padStart(2, "0");

    /*
     * fromZonedTime interpreta la fecha como horario de Chile
     * y la convierte al instante UTC correcto.
     */
    const desde = fromZonedTime(
        `${year}-${monthText}-01T00:00:00`,
        CHILE_TIMEZONE
    );

    const hasta = fromZonedTime(
        `${nextYear}-${nextMonthText}-01T00:00:00`,
        CHILE_TIMEZONE
    );

    return {
        desde,
        hasta,
    };
}

function formatChileDateKey(date: Date): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: CHILE_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(date);
}

/* =========================================================
   EMPRESAS ACTIVAS
========================================================= */

function buildEquipoEmpresaActivaWhere():
    Prisma.EquipoWhereInput {
    return {
        OR: [
            /*
             * Empresa asignada directamente al equipo.
             */
            {
                empresaId: {
                    not: null,
                },
                empresa: {
                    is: {
                        isActive: true,
                    },
                },
            },

            /*
             * Si no tiene empresa directa, se usa
             * la empresa del solicitante.
             */
            {
                empresaId: null,
                solicitante: {
                    is: {
                        empresa: {
                            is: {
                                isActive: true,
                            },
                        },
                    },
                },
            },

            /*
             * Equipos aún sin clasificar.
             */
            {
                empresaId: null,
                idSolicitante: null,
            },
        ],
    };
}

/* =========================================================
   ESTADO DEL AGENTE
========================================================= */

function calcularEstadoAgente(
    lastSeenAt: Date | null,
    horasSinConexion: number,
    desinstaladoAt: Date | null = null,
    estadoGuardado: string | null = null
): EstadoAgenteCalculado {
    /*
     * El desinstalador avisó después del último envío: el agente ya no está.
     * Si el agente se reinstala y envía, lastSeenAt queda posterior y vuelve
     * a calcularse normal.
     */
    if (
        desinstaladoAt &&
        (!lastSeenAt || desinstaladoAt.getTime() >= lastSeenAt.getTime())
    ) {
        return "DESINSTALADO";
    }

    /* Mismo criterio que la ficha del equipo y el listado de Equipos */
    const estado = estadoAgenteEfectivo(
        estadoGuardado,
        lastSeenAt,
        horasSinConexion
    );

    /* El dashboard no distingue ADVERTENCIA / CRITICO: cuentan como activos */
    return estado === "ADVERTENCIA" || estado === "CRITICO"
        ? "ACTIVO"
        : estado;
}

/* =========================================================
   ESTADO ACTUAL DE ONEDRIVE
========================================================= */

function calcularEstadoActualOneDrive(
    detalle: {
        oneDriveInstalado: boolean | null;
        oneDriveEnEjecucion: boolean | null;
        oneDriveOperativo: boolean | null;
        oneDriveUsuario: string | null;
        oneDriveEstado: string | null;
    } | null
): EstadoOneDriveCalculado {
    if (!detalle) {
        return "SIN_INFORMACION";
    }

    if (detalle.oneDriveInstalado === false) {
        return "NO_INSTALADO";
    }

    if (detalle.oneDriveInstalado !== true) {
        return "SIN_INFORMACION";
    }

    if (detalle.oneDriveEnEjecucion === false) {
        return "NO_EJECUTANDO";
    }

    if (!detalle.oneDriveUsuario?.trim()) {
        return "SIN_USUARIO";
    }

    if (detalle.oneDriveOperativo === true) {
        return "OPERATIVO";
    }

    return "CON_ADVERTENCIAS";
}

/* =========================================================
   SALUD MENSUAL DE ONEDRIVE
========================================================= */

function calcularSaludMensualOneDrive(
    eventos: Array<{
        metadata: Prisma.JsonValue | null;
    }>
): {
    estado: SaludOneDriveMensual;
    totalAnalisisConDatos: number;
    analisisOperativos: number;
    analisisConFalla: number;
    porcentajeOperativo: number;
    usuariosDetectados: string[];
    versionesDetectadas: string[];
} {
    const snapshots = eventos
        .map((evento) => {
            const metadata =
                parseEventMetadata(evento.metadata);

            const instalado =
                boolOrNull(metadata.oneDriveInstalado);

            const enEjecucion =
                boolOrNull(metadata.oneDriveEnEjecucion);

            const operativo =
                boolOrNull(metadata.oneDriveOperativo);

            const usuario =
                String(
                    metadata.oneDriveUsuario ?? ""
                ).trim();

            const version =
                String(
                    metadata.oneDriveVersion ?? ""
                ).trim();

            return {
                instalado,
                enEjecucion,
                operativo,
                usuario:
                    usuario || null,
                version:
                    version || null,
            };
        })
        .filter(
            (snapshot) =>
                snapshot.instalado !== null ||
                snapshot.enEjecucion !== null ||
                snapshot.operativo !== null
        );

    if (snapshots.length === 0) {
        return {
            estado: "SIN_DATOS",
            totalAnalisisConDatos: 0,
            analisisOperativos: 0,
            analisisConFalla: 0,
            porcentajeOperativo: 0,
            usuariosDetectados: [],
            versionesDetectadas: [],
        };
    }

    const todosNoInstalados = snapshots.every(
        (snapshot) =>
            snapshot.instalado === false
    );

    const usuariosDetectados = Array.from(
        new Set(
            snapshots
                .map((snapshot) => snapshot.usuario)
                .filter(
                    (value): value is string =>
                        Boolean(value)
                )
        )
    );

    const versionesDetectadas = Array.from(
        new Set(
            snapshots
                .map((snapshot) => snapshot.version)
                .filter(
                    (value): value is string =>
                        Boolean(value)
                )
        )
    );

    if (todosNoInstalados) {
        return {
            estado: "NO_INSTALADO",
            totalAnalisisConDatos: snapshots.length,
            analisisOperativos: 0,
            analisisConFalla: snapshots.length,
            porcentajeOperativo: 0,
            usuariosDetectados,
            versionesDetectadas,
        };
    }

    const analisisOperativos =
        snapshots.filter(
            (snapshot) =>
                snapshot.operativo === true
        ).length;

    const analisisConFalla =
        snapshots.length - analisisOperativos;

    const porcentajeOperativo = Number(
        (
            (
                analisisOperativos /
                snapshots.length
            ) *
            100
        ).toFixed(1)
    );

    let estado: SaludOneDriveMensual;

    if (porcentajeOperativo === 100) {
        estado = "ESTABLE";
    } else if (porcentajeOperativo >= 70) {
        estado = "INTERMITENTE";
    } else {
        estado = "CON_FALLAS";
    }

    return {
        estado,
        totalAnalisisConDatos: snapshots.length,
        analisisOperativos,
        analisisConFalla,
        porcentajeOperativo,
        usuariosDetectados,
        versionesDetectadas,
    };
}

/* =========================================================
   ENDPOINT
   GET /api/equipos/agent/dashboard
========================================================= */

export async function getEquipoAgentDashboard(
    req: Request,
    res: Response
) {
    try {
        const current =
            getCurrentChileYearMonth();

        const query = dashboardQuerySchema.parse({
            ...req.query,
            year:
                req.query.year ??
                current.year,
            month:
                req.query.month ??
                current.month,
        });

        const year =
            query.year ?? current.year;

        const month =
            query.month ?? current.month;

        const search =
            query.search?.trim() ?? "";

        const user =
            (req as any).user;

        const isCliente =
            user?.rol === "CLIENTE";

        const empresaIdUsuario =
            user?.empresaId
                ? Number(user.empresaId)
                : null;

        const empresaIdFiltro =
            isCliente && empresaIdUsuario
                ? empresaIdUsuario
                : query.empresaId;

        /*
 * Se valida la variable para evitar que un valor inválido
 * deje todos los agentes en un estado incorrecto.
 */
        /* AGENT_OFFLINE_AFTER_HOURS o intervalo de envío + 7 días: estado-agente.service */
        const horasSinConexion = horasSinConexionAgente();

        const versionRecomendada =
            process.env.AGENT_RECOMMENDED_VERSION?.trim() ||
            "11.0.0";

        const versionRecomendadaMac =
            process.env.AGENT_RECOMMENDED_VERSION_MAC?.trim() ||
            "1.0.0";

        const { desde, hasta } =
            getChileMonthRange(year, month);

        const andConditions:
            Prisma.EquipoWhereInput[] = [
                {
                    deletedAt: null,
                },
                buildEquipoEmpresaActivaWhere(),
            ];

        if (empresaIdFiltro) {
            andConditions.push({
                OR: [
                    {
                        empresaId:
                            empresaIdFiltro,
                    },
                    {
                        empresaId: null,
                        solicitante: {
                            is: {
                                empresaId:
                                    empresaIdFiltro,
                            },
                        },
                    },
                ],
            });
        }

        if (search) {
            andConditions.push({
                OR: [
                    {
                        serial: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        hostname: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        marca: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        modelo: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        usuarioActual: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        agenteVersion: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        solicitante: {
                            is: {
                                nombre: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    },
                    {
                        solicitante: {
                            is: {
                                email: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    },
                    {
                        empresa: {
                            is: {
                                nombre: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    },
                    {
                        detalle: {
                            is: {
                                oneDriveUsuario: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    },
                    {
                        detalle: {
                            is: {
                                oneDriveVersion: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    },
                ],
            });
        }

        const equipos =
            await prisma.equipo.findMany({
                where: {
                    AND: andConditions,
                },

                select: {
                    id_equipo: true,
                    serial: true,
                    marca: true,
                    modelo: true,
                    tipo: true,
                    estado: true,

                    hostname: true,
                    usuarioActual: true,
                    localIp: true,

                    agenteActivo: true,
                    estadoAgente: true,
                    agenteVersion: true,
                    lastSeenAt: true,
                    lastBootAt: true,

                    ramGb: true,
                    diskTotalGb: true,
                    diskFreeGb: true,

                    empresaId: true,
                    idSolicitante: true,

                    requiereRevisionSolicitante: true,
                    motivoRevisionSolicitante: true,

                    empresa: {
                        select: {
                            id_empresa: true,
                            nombre: true,
                        },
                    },

                    solicitante: {
                        select: {
                            id_solicitante: true,
                            nombre: true,
                            email: true,
                            empresaId: true,

                            empresa: {
                                select: {
                                    id_empresa: true,
                                    nombre: true,
                                },
                            },
                        },
                    },

                    detalle: {
                        select: {
                            so: true,

                            antivirusNombre: true,
                            antivirusActivo: true,
                            firewallActivo: true,
                            bitlockerEstado: true,
                            windowsUpdate: true,

                            oneDrive: true,
                            oneDriveEstado: true,
                            oneDriveInstalado: true,
                            oneDriveEnEjecucion: true,
                            oneDriveOperativo: true,
                            oneDriveUsuario: true,
                            oneDriveVersion: true,
                            oneDriveDetalle: true,
                        },
                    },

                    agenteEventos: {
                        where: {
                            tipo: {
                                in: [
                                    ...INVENTORY_EVENT_TYPES,
                                ],
                            },

                            createdAt: {
                                gte: desde,
                                lt: hasta,
                            },
                        },

                        select: {
                            id: true,
                            tipo: true,
                            mensaje: true,
                            metadata: true,
                            createdAt: true,
                        },

                        orderBy: {
                            createdAt: "desc",
                        },
                    },
                },

                orderBy: [
                    {
                        lastSeenAt: "desc",
                    },
                    {
                        id_equipo: "desc",
                    },
                ],
            });

        /*
 * Último aviso de desinstalación de cada equipo (evento del desinstalador).
 */
        const eventosDesinstalacion =
            equipos.length > 0
                ? await prisma.equipoAgenteEvento.findMany({
                    where: {
                        tipo: "AGENTE_DESINSTALADO",
                        equipoId: {
                            in: equipos.map((e) => e.id_equipo),
                        },
                    },
                    select: {
                        equipoId: true,
                        createdAt: true,
                        metadata: true,
                    },
                    orderBy: {
                        createdAt: "desc",
                    },
                })
                : [];

        const desinstalacionPorEquipo =
            new Map<number, { fecha: Date; por: string | null }>();

        for (const evento of eventosDesinstalacion) {
            if (desinstalacionPorEquipo.has(evento.equipoId)) continue;

            const metadata = evento.metadata as Record<string, any> | null;
            const por = metadata?.["Desinstalado por"]?.after;

            desinstalacionPorEquipo.set(evento.equipoId, {
                fecha: evento.createdAt,
                por: typeof por === "string" ? por : null,
            });
        }

        /*
  * Tokens de cada equipo:
  *   - con un token activo            → TOKEN
  *   - con tokens, pero todos revocados → REVOCADO (no cuenta como key antigua)
  *   - sin tokens                     → KEY_GLOBAL
  */
        const tokensEquipos =
            equipos.length > 0
                ? await prisma.agenteToken.findMany({
                    where: {
                        equipoId: {
                            in: equipos.map((e) => e.id_equipo),
                        },
                    },
                    select: { equipoId: true, revocadoAt: true },
                })
                : [];

        const equiposConToken = new Set<number>();
        const equiposConTokenRevocado = new Set<number>();

        for (const t of tokensEquipos) {
            if (t.equipoId === null) continue;

            if (t.revocadoAt === null) {
                equiposConToken.add(t.equipoId);
            } else {
                equiposConTokenRevocado.add(t.equipoId);
            }
        }

        const itemsTodos =
            equipos.map((equipo) => {
                const empresaFinal =
                    equipo.empresa ??
                    equipo.solicitante?.empresa ??
                    null;

                const desinstalacion =
                    desinstalacionPorEquipo.get(equipo.id_equipo) ?? null;

                const estadoAgenteCalculado =
                    calcularEstadoAgente(
                        equipo.lastSeenAt,
                        horasSinConexion,
                        desinstalacion?.fecha ?? null,
                        equipo.estadoAgente
                    );

                const estadoOneDriveCalculado =
                    calcularEstadoActualOneDrive(
                        equipo.detalle
                    );

                const saludMensualOneDrive =
                    calcularSaludMensualOneDrive(
                        equipo.agenteEventos
                    );

                const ultimoEventoMes =
                    equipo.agenteEventos[0] ??
                    null;

                const diasAnalizados =
                    Array.from(
                        new Set(
                            equipo.agenteEventos.map(
                                (evento) =>
                                    formatChileDateKey(
                                        evento.createdAt
                                    )
                            )
                        )
                    );

                const plataformaAgente =
                    esAgenteMac(
                        equipo.agenteVersion,
                        equipo.detalle?.so,
                    )
                        ? "MACOS"
                        : "WINDOWS";

                const versionRecomendadaEquipo =
                    plataformaAgente === "MACOS"
                        ? versionRecomendadaMac
                        : versionRecomendada;

                /* Solo se marca si la versión es ANTERIOR a la recomendada. */
                const versionDesactualizada =
                    Boolean(
                        equipo.agenteVersion &&
                        esVersionAnterior(
                            equipo.agenteVersion,
                            versionRecomendadaEquipo,
                        )
                    );

                const alertas: string[] = [];

                if (
                    estadoAgenteCalculado ===
                    "SIN_CONEXION"
                ) {
                    alertas.push(
                        "El agente no reporta dentro del tiempo esperado."
                    );
                }

                if (
                    estadoAgenteCalculado ===
                    "SIN_AGENTE"
                ) {
                    alertas.push(
                        "El equipo no registra agente de inventario."
                    );
                }

                if (versionDesactualizada) {
                    alertas.push(
                        `La versión del agente es anterior a la recomendada (${versionRecomendadaEquipo}).`
                    );
                }

                /*
 * Solo se generan alertas cuando existe una condición
 * concreta que requiere revisión.
 *
 * SIN_INFORMACION no se considera una falla:
 * significa que el agente todavía no ha entregado datos.
 */
                if (
                    estadoOneDriveCalculado ===
                    "NO_EJECUTANDO"
                ) {
                    alertas.push(
                        "OneDrive está instalado, pero no se encuentra en ejecución."
                    );
                }

                if (
                    estadoOneDriveCalculado ===
                    "SIN_USUARIO"
                ) {
                    alertas.push(
                        "OneDrive está instalado, pero no tiene un usuario detectado."
                    );
                }

                if (
                    estadoOneDriveCalculado ===
                    "CON_ADVERTENCIAS"
                ) {
                    alertas.push(
                        "OneDrive está instalado, pero reporta advertencias."
                    );
                }

                if (
                    estadoOneDriveCalculado ===
                    "NO_INSTALADO"
                ) {
                    alertas.push(
                        "OneDrive no se encuentra instalado en el equipo."
                    );
                }

                /*
                 * La salud mensual se evalúa de forma independiente
                 * respecto del estado actual.
                 */
                if (
                    saludMensualOneDrive.estado ===
                    "INTERMITENTE"
                ) {
                    alertas.push(
                        `OneDrive tuvo una operatividad intermitente durante el mes (${saludMensualOneDrive.porcentajeOperativo}%).`
                    );
                }

                if (
                    saludMensualOneDrive.estado ===
                    "CON_FALLAS"
                ) {
                    alertas.push(
                        `OneDrive presentó fallas durante el mes (${saludMensualOneDrive.porcentajeOperativo}% operativo).`
                    );
                }

                if (
                    equipo.requiereRevisionSolicitante
                ) {
                    alertas.push(
                        "La clasificación del solicitante requiere revisión."
                    );
                }

                return {
                    idEquipo:
                        equipo.id_equipo,

                    serial:
                        equipo.serial,

                    marca:
                        equipo.marca,

                    modelo:
                        equipo.modelo,

                    tipo:
                        equipo.tipo,

                    estadoEquipo:
                        equipo.estado,

                    empresa: empresaFinal
                        ? {
                            id:
                                empresaFinal.id_empresa,
                            nombre:
                                empresaFinal.nombre,
                        }
                        : null,

                    solicitante:
                        equipo.solicitante
                            ? {
                                id:
                                    equipo.solicitante.id_solicitante,
                                nombre:
                                    equipo.solicitante.nombre,
                                email:
                                    equipo.solicitante.email,
                            }
                            : null,

                    hardware: {
                        ramGb:
                            equipo.ramGb,

                        diskTotalGb:
                            equipo.diskTotalGb,

                        diskFreeGb:
                            equipo.diskFreeGb,

                        sistemaOperativo:
                            equipo.detalle?.so ??
                            null,
                    },

                    agente: {
                        instalado:
                            Boolean(
                                equipo.lastSeenAt
                            ),

                        estadoGuardado:
                            equipo.estadoAgente,

                        estado:
                            estadoAgenteCalculado,

                        /* TOKEN | REVOCADO | KEY_GLOBAL; null si no tiene agente o está desinstalado */
                        autenticacion:
                            estadoAgenteCalculado === "SIN_AGENTE" ||
                                estadoAgenteCalculado === "DESINSTALADO"
                                ? null
                                : equiposConToken.has(equipo.id_equipo)
                                    ? "TOKEN"
                                    : equiposConTokenRevocado.has(equipo.id_equipo)
                                        ? "REVOCADO"
                                        : "KEY_GLOBAL",

                        desinstalado:
                            estadoAgenteCalculado === "DESINSTALADO" && desinstalacion
                                ? {
                                    fecha: desinstalacion.fecha,
                                    por: desinstalacion.por,
                                }
                                : null,

                        version:
                            equipo.agenteVersion,

                        plataforma:
                            plataformaAgente,

                        versionRecomendada:
                            versionRecomendadaEquipo,

                        versionDesactualizada,

                        ultimaConexion:
                            equipo.lastSeenAt,

                        ultimoArranque:
                            equipo.lastBootAt,

                        hostname:
                            equipo.hostname,

                        usuarioActual:
                            equipo.usuarioActual,

                        localIp:
                            equipo.localIp,
                    },

                    analisisMes: {
                        analizado:
                            equipo.agenteEventos.length >
                            0,

                        cantidad:
                            equipo.agenteEventos.length,

                        diasAnalizados:
                            diasAnalizados.length,

                        ultimoAnalisis:
                            ultimoEventoMes?.createdAt ??
                            null,

                        ultimoTipo:
                            ultimoEventoMes?.tipo ??
                            null,
                    },

                    seguridad: {
                        antivirusNombre:
                            equipo.detalle
                                ?.antivirusNombre ??
                            null,

                        antivirusActivo:
                            equipo.detalle
                                ?.antivirusActivo ??
                            null,

                        firewallActivo:
                            equipo.detalle
                                ?.firewallActivo ??
                            null,

                        cifradoEstado:
                            equipo.detalle
                                ?.bitlockerEstado ??
                            null,

                        windowsUpdate:
                            equipo.detalle
                                ?.windowsUpdate ??
                            null,
                    },

                    oneDrive: {
                        estado:
                            estadoOneDriveCalculado,

                        resumen:
                            equipo.detalle
                                ?.oneDrive ??
                            null,

                        estadoReportado:
                            equipo.detalle
                                ?.oneDriveEstado ??
                            null,

                        instalado:
                            equipo.detalle
                                ?.oneDriveInstalado ??
                            null,

                        enEjecucion:
                            equipo.detalle
                                ?.oneDriveEnEjecucion ??
                            null,

                        operativo:
                            equipo.detalle
                                ?.oneDriveOperativo ??
                            null,

                        usuario:
                            equipo.detalle
                                ?.oneDriveUsuario ??
                            null,

                        version:
                            equipo.detalle
                                ?.oneDriveVersion ??
                            null,

                        detalle:
                            equipo.detalle
                                ?.oneDriveDetalle ??
                            null,

                        saludMes:
                            saludMensualOneDrive,
                    },

                    clasificacion: {
                        requiereRevision:
                            equipo.requiereRevisionSolicitante,

                        motivo:
                            equipo.motivoRevisionSolicitante,
                    },

                    alertas,
                };
            });

        /* =========================================================
   SEPARACIÓN: DASHBOARD / FUERA DE OPERACIÓN / EXCLUIDOS
   - Excluidos: dados de baja o tipos que no son PC (no pueden
     ejecutar el agente). Se informan con conteo y listado.
   - Fuera de operación: EN_STOCK / EN_RIDS. Se muestran aparte.
   - itemsBase: el resto, que es lo que mide el dashboard.
========================================================= */

        const motivosExclusion = (item: (typeof itemsTodos)[number]): MotivoExclusion[] => {
            const motivos: MotivoExclusion[] = [];
            if (item.estadoEquipo === "DADO_DE_BAJA") motivos.push("DADO_DE_BAJA");
            if (item.estadoEquipo === "VENDIDO") motivos.push("VENDIDO");
            if (!TIPOS_PC.has(String(item.tipo))) motivos.push("NO_ES_PC");
            return motivos;
        };

        const excluidosLista: Array<{
            idEquipo: number;
            serial: string | null;
            marca: string;
            modelo: string;
            tipo: string;
            estadoEquipo: string;
            empresa: { id: number; nombre: string } | null;
            hostname: string | null;
            ultimaConexion: Date | null;
            estadoAgente: EstadoAgenteCalculado;
            motivos: MotivoExclusion[];
        }> = [];

        const fueraDeOperacionItems: typeof itemsTodos = [];
        const itemsBase: typeof itemsTodos = [];

        for (const item of itemsTodos) {
            const motivos = motivosExclusion(item);

            if (motivos.length > 0) {
                excluidosLista.push({
                    idEquipo: item.idEquipo,
                    serial: item.serial,
                    marca: item.marca,
                    modelo: item.modelo,
                    tipo: String(item.tipo),
                    estadoEquipo: String(item.estadoEquipo),
                    empresa: item.empresa,
                    hostname: item.agente.hostname,
                    ultimaConexion: item.agente.ultimaConexion,
                    estadoAgente: item.agente.estado,
                    motivos,
                });
                continue;
            }

            if (ESTADOS_FUERA_OPERACION.has(String(item.estadoEquipo))) {
                fueraDeOperacionItems.push(item);
                continue;
            }

            itemsBase.push(item);
        }

        const dadosDeBaja = excluidosLista.filter((e) =>
            e.motivos.includes("DADO_DE_BAJA"),
        );

        const vendidos = excluidosLista.filter((e) =>
            e.motivos.includes("VENDIDO"),
        );

        const noPc = excluidosLista.filter((e) =>
            e.motivos.includes("NO_ES_PC"),
        );

        const noPcPorTipoMap = new Map<string, number>();
        for (const e of noPc) {
            noPcPorTipoMap.set(e.tipo, (noPcPorTipoMap.get(e.tipo) ?? 0) + 1);
        }

        const excluidos = {
            total: excluidosLista.length,
            dadosDeBaja: {
                total: dadosDeBaja.length,
                /* Tienen agente registrado alguna vez */
                conAgente: dadosDeBaja.filter((e) => e.ultimaConexion !== null).length,
                /* Siguen reportando: el equipo aún está encendido */
                conAgenteActivo: dadosDeBaja.filter((e) => e.estadoAgente === "ACTIVO").length,
            },
            vendidos: {
                total: vendidos.length,
                conAgente: vendidos.filter((e) => e.ultimaConexion !== null).length,
                /* Un equipo vendido que sigue reportando aún tiene el agente instalado */
                conAgenteActivo: vendidos.filter((e) => e.estadoAgente === "ACTIVO").length,
            },
            noPc: {
                total: noPc.length,
                porTipo: Array.from(noPcPorTipoMap.entries())
                    .map(([tipo, cantidad]) => ({ tipo, cantidad }))
                    .sort((a, b) => b.cantidad - a.cantidad),
            },
            equipos: excluidosLista.sort(
                (a, b) =>
                    a.motivos[0]!.localeCompare(b.motivos[0]!) ||
                    (a.empresa?.nombre ?? "").localeCompare(b.empresa?.nombre ?? "", "es"),
            ),
        };

        const fueraDeOperacion = {
            total: fueraDeOperacionItems.length,
            enStock: fueraDeOperacionItems.filter((i) => i.estadoEquipo === "EN_STOCK").length,
            enRids: fueraDeOperacionItems.filter((i) => i.estadoEquipo === "EN_RIDS").length,
            items: fueraDeOperacionItems,
        };

        /* =========================================================
   COBERTURA POR EMPRESA

        /*
         * Se calcula desde itemsBase antes de aplicar filtros como:
         *
         * - estadoAgente
         * - estadoOneDrive
         * - saludOneDrive
         * - analizadoMes
         *
         * De esta forma, seleccionar "Analizados este mes"
         * no provoca que todas las empresas aparezcan con 100%.
         *
         * Sí respeta:
         *
         * - permisos del usuario
         * - empresa seleccionada
         * - búsqueda
         * - período mensual
         */
        const coberturaEmpresaMap =
            new Map<string, CoberturaEmpresaDashboard>();

        for (const item of itemsBase) {
            const empresaId =
                item.empresa?.id ?? null;

            const nombre =
                item.empresa?.nombre ??
                "Sin empresa";

            /*
             * Se utiliza el ID como clave para evitar juntar
             * empresas diferentes que tengan nombres iguales.
             */
            const key =
                empresaId !== null
                    ? String(empresaId)
                    : "sin-empresa";

            const current =
                coberturaEmpresaMap.get(key) ?? {
                    empresaId,
                    nombre,
                    total: 0,
                    revisados: 0,
                    pendientes: 0,
                    analisis: 0,
                    porcentaje: 0,
                };

            current.total += 1;

            current.analisis +=
                item.analisisMes.cantidad;

            if (item.analisisMes.analizado) {
                current.revisados += 1;
            }

            coberturaEmpresaMap.set(
                key,
                current
            );
        }

        const coberturaPorEmpresa:
            CoberturaEmpresaDashboard[] =
            Array.from(
                coberturaEmpresaMap.values()
            )
                .map((empresa) => {
                    const pendientes =
                        empresa.total -
                        empresa.revisados;

                    const porcentaje =
                        empresa.total > 0
                            ? Number(
                                (
                                    (
                                        empresa.revisados /
                                        empresa.total
                                    ) *
                                    100
                                ).toFixed(1)
                            )
                            : 0;

                    return {
                        ...empresa,
                        pendientes,
                        porcentaje,
                    };
                })
                .sort(
                    (a, b) =>
                        /*
                         * Primero aparecen las empresas con más
                         * equipos pendientes de revisión.
                         */
                        b.pendientes -
                        a.pendientes ||

                        /*
                         * En caso de empate, se priorizan las
                         * empresas con más equipos.
                         */
                        b.total -
                        a.total ||

                        /*
                         * Finalmente se ordenan alfabéticamente.
                         */
                        a.nombre.localeCompare(
                            b.nombre,
                            "es"
                        )
                );

        /*
 * Hostname sugerido y repetidos (solo usuarios internos).
 * Se calcula sobre itemsBase, con el solicitante actual de cada equipo.
 */
        const hostnamesControl: Map<number, HostnameControl> = isCliente
            ? new Map()
            : await calcularHostnamesEmpresas(
                itemsBase
                    .map((item) => item.empresa?.id)
                    .filter((id): id is number => typeof id === "number")
            );

        const items =
            itemsBase.filter((item) => {
                if (
                    query.estadoAgente !==
                    "TODOS" &&
                    item.agente.estado !==
                    query.estadoAgente
                ) {
                    return false;
                }

                if (
                    query.estadoOneDrive !==
                    "TODOS" &&
                    item.oneDrive.estado !==
                    query.estadoOneDrive
                ) {
                    return false;
                }

                if (
                    query.saludOneDrive !==
                    "TODOS" &&
                    item.oneDrive.saludMes.estado !==
                    query.saludOneDrive
                ) {
                    return false;
                }

                if (
                    query.analizadoMes ===
                    "ANALIZADO" &&
                    !item.analisisMes.analizado
                ) {
                    return false;
                }

                if (
                    query.analizadoMes ===
                    "NO_ANALIZADO" &&
                    item.analisisMes.analizado
                ) {
                    return false;
                }

                return true;
            });

        const resumen = {
            totalEquipos:
                items.length,

            equiposAnalizados:
                items.filter(
                    (item) =>
                        item.analisisMes.analizado
                ).length,

            equiposNoAnalizados:
                items.filter(
                    (item) =>
                        !item.analisisMes.analizado
                ).length,

            totalAnalisis:
                items.reduce(
                    (sum, item) =>
                        sum +
                        item.analisisMes.cantidad,
                    0
                ),

            agentesActivos:
                items.filter(
                    (item) =>
                        item.agente.estado ===
                        "ACTIVO"
                ).length,

            agentesSinConexion:
                items.filter(
                    (item) =>
                        item.agente.estado ===
                        "SIN_CONEXION"
                ).length,

            equiposSinAgente:
                items.filter(
                    (item) =>
                        item.agente.estado ===
                        "SIN_AGENTE"
                ).length,

            agentesDesinstalados:
                items.filter(
                    (item) =>
                        item.agente.estado ===
                        "DESINSTALADO"
                ).length,

            agentesKeyGlobal:
                items.filter(
                    (item) =>
                        item.agente.autenticacion ===
                        "KEY_GLOBAL"
                ).length,

            agentesDesactualizados:
                items.filter(
                    (item) =>
                        item.agente
                            .versionDesactualizada
                ).length,

            pendientesClasificacion:
                items.filter(
                    (item) =>
                        item.clasificacion
                            .requiereRevision
                ).length,

            oneDriveOperativo:
                items.filter(
                    (item) =>
                        item.oneDrive.estado ===
                        "OPERATIVO"
                ).length,

            oneDriveNoInstalado:
                items.filter(
                    (item) =>
                        item.oneDrive.estado ===
                        "NO_INSTALADO"
                ).length,

            /*
            * Solo condiciones confirmadas que requieren revisión.
 * SIN_INFORMACION se contabiliza aparte.
 */
            oneDriveConAdvertencias:
                items.filter(
                    (item) =>
                        [
                            "NO_EJECUTANDO",
                            "SIN_USUARIO",
                            "CON_ADVERTENCIAS",
                        ].includes(
                            item.oneDrive.estado
                        )
                ).length,

            /*
             * Equipos donde el agente todavía no ha entregado
             * información suficiente de OneDrive.
             */
            oneDriveSinInformacion:
                items.filter(
                    (item) =>
                        item.oneDrive.estado ===
                        "SIN_INFORMACION"
                ).length,

            oneDriveEstableMes:
                items.filter(
                    (item) =>
                        item.oneDrive.saludMes
                            .estado === "ESTABLE"
                ).length,

            oneDriveIntermitenteMes:
                items.filter(
                    (item) =>
                        item.oneDrive.saludMes
                            .estado ===
                        "INTERMITENTE"
                ).length,

            oneDriveConFallasMes:
                items.filter(
                    (item) =>
                        item.oneDrive.saludMes
                            .estado ===
                        "CON_FALLAS"
                ).length,
        };

        const hostnameNoEstandar = isCliente
            ? null
            : items.filter((item) => {
                const h = hostnamesControl.get(item.idEquipo);
                return Boolean(h?.sugerido && !h.coincide);
            }).length;

        const hostnameRepetidos = isCliente
            ? null
            : items.filter((item) => hostnamesControl.get(item.idEquipo)?.repetido).length;

        const porcentajeAnalizados =
            resumen.totalEquipos > 0
                ? Number(
                    (
                        (
                            resumen.equiposAnalizados /
                            resumen.totalEquipos
                        ) *
                        100
                    ).toFixed(1)
                )
                : 0;

        const eventosPorDiaMap =
            new Map<
                string,
                {
                    analisis: number;
                    equipos: Set<number>;
                    oneDriveOperativos: number;
                    oneDriveConFalla: number;
                }
            >();

        /*
 * Índice en memoria para localizar equipos por ID
 * sin ejecutar Array.find en cada iteración.
 */
        const equiposById = new Map(
            equipos.map((equipo) => [
                equipo.id_equipo,
                equipo,
            ])
        );

        for (const item of items) {
            const equipoOriginal =
                equiposById.get(
                    item.idEquipo
                );

            if (!equipoOriginal) continue;

            for (
                const evento of
                equipoOriginal.agenteEventos
            ) {
                const fecha =
                    formatChileDateKey(
                        evento.createdAt
                    );

                const currentDay =
                    eventosPorDiaMap.get(fecha) ?? {
                        analisis: 0,
                        equipos:
                            new Set<number>(),
                        oneDriveOperativos: 0,
                        oneDriveConFalla: 0,
                    };

                currentDay.analisis += 1;
                currentDay.equipos.add(
                    item.idEquipo
                );

                const metadata =
                    parseEventMetadata(
                        evento.metadata
                    );

                const oneDriveOperativo =
                    boolOrNull(
                        metadata.oneDriveOperativo
                    );

                if (
                    oneDriveOperativo === true
                ) {
                    currentDay
                        .oneDriveOperativos += 1;
                }

                if (
                    oneDriveOperativo === false
                ) {
                    currentDay
                        .oneDriveConFalla += 1;
                }

                eventosPorDiaMap.set(
                    fecha,
                    currentDay
                );
            }
        }

        const actividadPorDia =
            Array.from(
                eventosPorDiaMap.entries()
            )
                .map(([fecha, value]) => ({
                    fecha,
                    analisis:
                        value.analisis,
                    equiposAnalizados:
                        value.equipos.size,
                    oneDriveOperativos:
                        value.oneDriveOperativos,
                    oneDriveConFalla:
                        value.oneDriveConFalla,
                }))
                .sort((a, b) =>
                    a.fecha.localeCompare(b.fecha)
                );

        const versionesAgenteMap =
            new Map<string, number>();

        const versionesOneDriveMap =
            new Map<string, number>();

        for (const item of items) {
            const agenteVersion =
                item.agente.version ??
                "Sin versión";

            versionesAgenteMap.set(
                agenteVersion,
                (
                    versionesAgenteMap.get(
                        agenteVersion
                    ) ?? 0
                ) + 1
            );

            const oneDriveVersion =
                item.oneDrive.version ??
                "Sin versión";

            versionesOneDriveMap.set(
                oneDriveVersion,
                (
                    versionesOneDriveMap.get(
                        oneDriveVersion
                    ) ?? 0
                ) + 1
            );
        }

        const versionesAgente =
            Array.from(
                versionesAgenteMap.entries()
            )
                .map(([version, cantidad]) => ({
                    version,
                    cantidad,
                }))
                .sort(
                    (a, b) =>
                        b.cantidad -
                        a.cantidad
                );

        const versionesOneDrive =
            Array.from(
                versionesOneDriveMap.entries()
            )
                .map(([version, cantidad]) => ({
                    version,
                    cantidad,
                }))
                .sort(
                    (a, b) =>
                        b.cantidad -
                        a.cantidad
                );

        return res.json({
            ok: true,

            periodo: {
                year,
                month,
                desde,
                hasta,
                timezone:
                    CHILE_TIMEZONE,
            },

            configuracion: {
                horasSinConexion,
                intervaloEnvioDias: intervaloEnvioDias(),
                actualizacionAutomatica: modoActualizacionAgente(),
                versionAgenteRecomendada:
                    versionRecomendada,
                versionAgenteRecomendadaMac:
                    versionRecomendadaMac,
                tiposPcIncluidos: [...TIPOS_PC],
                estadosFueraDeOperacion: [...ESTADOS_FUERA_OPERACION],

                criteriosOneDrive: {
                    requiereInstalado: true,
                    requiereEjecucion: true,
                    requiereUsuario: true,
                    requiereOperativo: true,
                },

                tiposEventosInventario: [
                    ...INVENTORY_EVENT_TYPES,
                ],
            },

            resumen: {
                ...resumen,
                porcentajeAnalizados,
                hostnameNoEstandar,
                hostnameRepetidos,
            },

            graficos: {
                actividadPorDia,
                versionesAgente,
                versionesOneDrive,

                /*
                 * Cobertura calculada desde la base completa de equipos
                 * que cumplen permisos, búsqueda, empresa y período.
                 */
                coberturaPorEmpresa,
            },

            items: items.map((item) => ({
                ...item,
                hostnameControl: hostnamesControl.get(item.idEquipo) ?? null,
            })),

            /* Equipos que no entran al dashboard, con su explicación */
            excluidos,

            /* EN_STOCK / EN_RIDS: se muestran en una sección aparte */
            fueraDeOperacion,
        });
    } catch (error) {
        console.error(
            "❌ Error obteniendo dashboard del agente:",
            error
        );

        if (error instanceof z.ZodError) {
            return res.status(400).json({
                ok: false,
                error:
                    "Parámetros inválidos",
                details:
                    error.flatten(),
            });
        }

        return res.status(500).json({
            ok: false,
            error:
                "Error interno obteniendo dashboard del agente",
        });
    }
}