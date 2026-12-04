// src/controllers/controllers-agente-inventario/equipo-agent.controller.ts
import type { Request, Response } from "express";
import { prisma, prismaBase } from "../../lib/prisma.js";

import { obtenerHostnameSugerido } from "../../service/equipos/hostname-sugerido.service.js";
import { estadoAgenteEfectivo } from "../../service/equipos/estado-agente.service.js";
import { intervaloEnvioDias } from "../../service/agente/agente-update.service.js";

import {
    autenticarAgente,
    equipoTuvoToken,
    keyGlobalValida,
    MENSAJE_KEY_GLOBAL_RECHAZADA,
    vincularTokenAEquipo,
} from "../../service/agente/agente-auth.service.js";

type EquipoAgentPayload = {
    empresaId?: number | string | null;
    solicitanteId?: number | string | null;

    empresaNombre?: string | null;
    dominioEmpresa?: string | null;

    solicitanteEmail?: string | null;
    solicitanteNombre?: string | null;
    solicitanteEmailFuente?: string | null;
    conflictoCorreos?:
    boolean | string | null;

    correoSeleccionadoPorTecnico?:
    boolean | string | null;

    seleccionManualPersistida?:
    boolean | string | null;

    requiereRevisionSolicitante?:
    boolean | string | null;
    emailsDetectados?: Array<{
        email?: string | null;
        source?: string | null;
    }>;

    hostname?: string | null;
    serial?: string | null;

    /* Agente >= 12: identificación de hardware (equipos armados) */
    hardwareId?: string | null;
    hostnameRenombrado?: {
        anterior?: string | null;
        nuevo?: string | null;
        fecha?: string | null;
        tecnicoEmail?: string | null;
        usuarioWindows?: string | null;
    } | null;
    serialFuente?: string | null;
    serialBios?: string | null;
    serialPlaca?: string | null;
    uuidEquipo?: string | null;
    esEquipoArmado?: boolean | string | null;

    marca?: string | null;
    modelo?: string | null;
    procesador?: string | null;

    ramGb?: number | string | null;
    ramResumen?: string | null;
    ramTipo?: string | null;
    ramSlotsUsados?: number | string | null;
    ramVelocidadMhz?: number | string | null;
    ramModulos?: Array<{
        capacidadGb?: number | string | null;
        tipo?: string | null;
        velocidadMhz?: number | string | null;
        slot?: string | null;
        banco?: string | null;
        fabricante?: string | null;
        parte?: string | null;
    }>;

    diskTotalGb?: number | string | null;
    diskFreeGb?: number | string | null;

    osName?: string | null;
    osVersion?: string | null;
    osBuild?: string | null;

    usuarioActual?: string | null;
    dominio?: string | null;
    localIp?: string | null;
    publicIp?: string | null;
    macAddress?: string | null;
    macWifi?: string | null;
    macEthernet?: string | null;

    lastBootAt?: string | null;
    uptimeText?: string | null;
    uptimeSeconds?: number | string | null;
    agenteVersion?: string | null;

    source?: string | null;
    tecnicoEmail?: string | null; // compatibilidad con agentes antiguos
    tecnicoInstaladorEmail?: string | null;
    usuarioWindowsEjecutor?: string | null;
    taskUserConfigurado?: string | null;

    platform?: string | null;
    usuarioMacEjecutor?: string | null;
    launchdLabel?: string | null;
    fileVaultEstado?: string | null;

    antivirusNombre?: string | null;
    antivirusActivo?: boolean | null;
    firewallActivo?: boolean | null;
    bitlockerEstado?: string | null;
    windowsUpdate?: string | null;

    tipoDd?: string | null;
    estadoAlm?: string | null;
    office?: string | null;
    teamViewer?: string | null;

    oneDrive?: string | null;
    oneDriveEstado?: string | null;
    oneDriveInstalado?: boolean | string | null;
    oneDriveEnEjecucion?: boolean | string | null;
    oneDriveOperativo?: boolean | string | null;
    oneDriveVersion?: string | null;
    oneDriveUsuario?: string | null;
    oneDriveDetalle?: any;

    bateriaPresente?: boolean | string | null;
    bateriaCantidad?: number | string | null;

    bateriaCargaPorcentaje?: number | string | null;

    bateriaCapacidadDisenoMWh?: number | string | null;
    bateriaCapacidadCompletaMWh?: number | string | null;

    bateriaSaludPorcentaje?: number | string | null;
    bateriaDesgastePorcentaje?: number | string | null;

    bateriaCiclos?: number | string | null;

    bateriaEstado?: string | null;

    bateriaNombre?: string | null;
    bateriaFabricante?: string | null;
    bateriaSerial?: string | null;
    bateriaQuimica?: string | null;

    bateriaAdvertencia?: string | null;

    adicionalesDetectados?: Array<{
        tipo?: string | null;

        nombre?: string | null;
        marca?: string | null;
        modelo?: string | null;

        descripcion?: string | null;
        cantidad?: number | string | null;
        serialAdicional?: string | null;

        macAddress?: string | null;
        ipAddress?: string | null;
        hostname?: string | null;
        ubicacion?: string | null;
    }>;

    softwares?: Array<{
        nombre?: string | null;
        version?: string | null;
        publisher?: string | null;
        installDate?: string | null;
    }>;
};

/* =========================
   HELPERS
========================= */

export function cleanString(
    value: unknown
): string | null {

    if (
        value === null ||
        value === undefined
    ) {
        return null;
    }

    /*
     * PostgreSQL no permite el carácter NUL (\u0000)
     * dentro de TEXT/VARCHAR.
     *
     * Puede llegar desde Registry, WMI, PowerShell,
     * aplicaciones instaladas u otros datos del agente.
     */
    const text =
        String(value)
            .replace(/\u0000/g, "")
            .trim();

    return (
        text.length > 0
            ? text
            : null
    );
}

/*
 * Outlook guarda el nombre del archivo de datos como <correo>.ost / .pst / .nst.
 * Esas extensiones no son dominios reales: se quitan del final del correo.
 */
function quitarExtensionDatosOutlook(
    email: string
): string {
    return email.replace(/\.(ost|pst|nst)$/i, "");
}

function normalizeEmailFromUnknown(
    value: unknown
): string | null {
    const raw =
        cleanString(value);

    if (!raw) {
        return null;
    }

    const normalized =
        quitarExtensionDatosOutlook(
            raw
                .trim()
                .toLowerCase()
        );

    /*
     * Primero comprobamos si el valor completo
     * ya es un email válido.
     */
    const exactEmailRegex =
        /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

    if (
        exactEmailRegex.test(
            normalized
        )
    ) {
        return normalized;
    }

    /*
     * Si viene incrustado dentro de una ruta
     * o texto del Registry, intentamos extraerlo.
     *
     * Ejemplo:
     *
     * microsoft.powershell.core\registry::...
     * \ana.riquelme@jpl.cl\0a0d...
     *
     * =>
     *
     * ana.riquelme@jpl.cl
     */
    const embeddedEmailRegex =
        /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/i;

    const match =
        normalized.match(
            embeddedEmailRegex
        );

    if (!match?.[0]) {
        return null;
    }

    return quitarExtensionDatosOutlook(
        match[0]
            .trim()
            .toLowerCase()
    );
}

function normalizarSerialAdicionalAgente(
    value: unknown
): string | null {
    const serial =
        cleanString(value);

    if (!serial) {
        return null;
    }

    const normalized =
        serial
            .trim()
            .toUpperCase();

    /*
     * Los monitores integrados/AIO suelen
     * reportar 0 o 1 como falso serial.
     */
    if (
        normalized === "0" ||
        normalized === "1"
    ) {
        return null;
    }

    if (
        normalized === "NULL" ||
        normalized === "N/A" ||
        normalized === "NA" ||
        normalized === "UNKNOWN"
    ) {
        return null;
    }

    return normalized;
}

function numberOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function dateOrNull(value: unknown): Date | null {
    if (!value || typeof value !== "string") return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
}

function formatFechaRevisionChileISO(): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Santiago",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
}

function boolOrNull(value: unknown): boolean | null {
    if (typeof value === "boolean") return value;
    return null;
}

/* Batería de una UPS conectada por USB (Windows la muestra como batería): no indica notebook */
export function esBateriaDeUps(nombre: unknown, fabricante: unknown): boolean {
    const texto = `${cleanString(nombre) ?? ""} ${cleanString(fabricante) ?? ""}`;

    return /\b(UPS|APC|CYBERPOWER|CYBER POWER|EATON|TRIPP|FORZA|POWERCOM)\b/i.test(texto);
}

function boolFromUnknown(value: unknown): boolean {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") return value.toLowerCase() === "true";
    return false;
}

/*
 * Seriales/UUID genéricos que traen las placas sin programar
 * (equipos armados): «To be filled by O.E.M.», «Default string», ceros, etc.
 * No identifican un equipo, así que se tratan como «sin serial».
 * Misma lista que Test-IdentificadorGenerico del agente.
 */
const SERIALES_GENERICOS = new Set([
    "TO BE FILLED BY O.E.M.",
    "DEFAULT STRING",
    "SYSTEM SERIAL NUMBER",
    "CHASSIS SERIAL NUMBER",
    "BASE BOARD SERIAL NUMBER",
    "NOT APPLICABLE",
    "NOT SPECIFIED",
    "SERIAL NUMBER",
    "NONE",
    "INVALID",
    "UNKNOWN",
    "O.E.M.",
    "OEM",
]);

export function esIdentificadorGenerico(value: string | null | undefined): boolean {
    const v = String(value ?? "").trim().toUpperCase();

    if (v.length < 4) return true;
    if (SERIALES_GENERICOS.has(v)) return true;
    if (/TO BE FILLED|O\.E\.M|DEFAULT STRING|SYSTEM SERIAL/.test(v)) return true;

    const alnum = v.replace(/[^A-Z0-9]/g, "");

    if (alnum.length < 4) return true;
    if (/^(0+|F+|X+|1+)$/.test(alnum)) return true;
    if (["123456789", "1234567890", "0123456789"].includes(alnum)) return true;
    if (alnum === "03000200040005000006000700080009") return true;

    return false;
}

export function validateAgentApiKey(req: Request): boolean {
    /* Tiempo constante (antes era ===) */
    return keyGlobalValida(req.header("x-agent-api-key"));
}

function buildRamText(ramGb: number | null): string | null {
    if (ramGb === null) return null;
    return `${ramGb} GB`;
}

function buildDiskText(
    totalGb: number | null,
    freeGb: number | null
): string | null {
    if (totalGb === null && freeGb === null) return null;

    if (totalGb !== null && freeGb !== null) {
        return `${totalGb} GB total / ${freeGb} GB libres`;
    }

    if (totalGb !== null) return `${totalGb} GB total`;
    return `${freeGb} GB libres`;
}

function buildSoText(
    osName: string | null,
    osVersion: string | null,
    osBuild: string | null
): string | null {
    const parts = [
        osName,
        osVersion ? `v${osVersion}` : null,
        osBuild ? `build ${osBuild}` : null,
    ].filter(Boolean);

    return parts.length > 0 ? parts.join(" - ") : null;
}

function getEmailDomain(
    email?: string | null
): string | null {
    const normalizedEmail =
        normalizeEmailFromUnknown(
            email
        );

    if (!normalizedEmail) {
        return null;
    }

    const domain =
        normalizedEmail
            .split("@")[1]
            ?.trim()
            .toLowerCase();

    return (
        domain ||
        null
    );
}

/* =========================
   RESOLUCIÓN AUTOMÁTICA
========================= */

async function resolveEmpresaFromAgent(
    body: EquipoAgentPayload
) {
    const empresaId =
        numberOrNull(
            body.empresaId
        );

    /*
     * 1. Buscar por ID,
     * pero SOLO si la empresa está activa.
     */
    if (empresaId) {
        const empresa =
            await prisma.empresa.findFirst({
                where: {
                    id_empresa:
                        empresaId,

                    isActive:
                        true,

                    deactivatedAt:
                        null,
                },
            });

        if (empresa) {
            return empresa;
        }
    }

    const dominioBody =
        cleanString(
            body.dominioEmpresa
        )?.toLowerCase();

    const dominioEmail =
        getEmailDomain(
            body.solicitanteEmail
        );

    const dominio =
        dominioBody ||
        dominioEmail;

    /*
     * 2. Buscar por dominio,
     * solo entre empresas activas.
     */
    if (dominio) {
        const empresa =
            await prisma.empresa.findFirst({
                where: {
                    isActive:
                        true,

                    deactivatedAt:
                        null,

                    dominios: {
                        has:
                            dominio,
                    },
                },
            });

        if (empresa) {
            return empresa;
        }
    }

    const empresaNombre =
        cleanString(
            body.empresaNombre
        );

    /*
     * 3. Buscar por nombre,
     * solo entre empresas activas.
     */
    if (empresaNombre) {
        const empresa =
            await prisma.empresa.findFirst({
                where: {
                    isActive:
                        true,

                    deactivatedAt:
                        null,

                    nombre: {
                        contains:
                            empresaNombre,

                        mode:
                            "insensitive",
                    },
                },
            });

        if (empresa) {
            return empresa;
        }
    }

    return null;
}

async function resolveSolicitanteFromAgent(
    body: EquipoAgentPayload,
    empresaId?: number | null
) {
    const email =
        normalizeEmailFromUnknown(
            body.solicitanteEmail
        );

    const correoSeleccionadoPorTecnico =
        boolFromUnknown(
            body.correoSeleccionadoPorTecnico
        );

    /*
     * =====================================================
     * PRIORIDAD 1:
     * Correo seleccionado explícitamente por el técnico.
     * =====================================================
     *
     * Si el técnico seleccionó un correo,
     * ese correo debe tener prioridad sobre
     * cualquier solicitanteId antiguo.
     */
    if (
        correoSeleccionadoPorTecnico &&
        email
    ) {
        const solicitantePorEmail =
            await prisma.solicitante.findFirst({
                where: {
                    email: {
                        equals:
                            email,

                        mode:
                            "insensitive",
                    },

                    isActive:
                        true,

                    deletedAt:
                        null,

                    deactivatedAt:
                        null,

                    empresa: {
                        is: {
                            isActive:
                                true,

                            deactivatedAt:
                                null,
                        },
                    },
                },
            });

        if (
            solicitantePorEmail
        ) {
            return solicitantePorEmail;
        }
    }

    /*
     * =====================================================
     * PRIORIDAD 2:
     * ID recibido por agentes antiguos.
     * =====================================================
     */
    const solicitanteId =
        numberOrNull(
            body.solicitanteId
        );

    if (
        solicitanteId
    ) {
        const solicitante =
            await prisma.solicitante.findFirst({
                where: {
                    id_solicitante:
                        solicitanteId,

                    isActive:
                        true,

                    deletedAt:
                        null,

                    deactivatedAt:
                        null,

                    empresa: {
                        is: {
                            isActive:
                                true,

                            deactivatedAt:
                                null,
                        },
                    },
                },
            });

        if (
            solicitante
        ) {
            return solicitante;
        }
    }

    if (!email) {
        return null;
    }

    /*
     * =====================================================
     * PRIORIDAD 3:
     * Email dentro de la empresa detectada.
     * =====================================================
     */
    if (empresaId) {
        const solicitanteEmpresa =
            await prisma.solicitante.findFirst({
                where: {
                    email: {
                        equals:
                            email,

                        mode:
                            "insensitive",
                    },

                    empresaId,

                    isActive:
                        true,

                    deletedAt:
                        null,

                    deactivatedAt:
                        null,

                    empresa: {
                        is: {
                            isActive:
                                true,

                            deactivatedAt:
                                null,
                        },
                    },
                },
            });

        if (
            solicitanteEmpresa
        ) {
            return solicitanteEmpresa;
        }
    }

    /*
     * =====================================================
     * PRIORIDAD 4:
     * Búsqueda global por email.
     * =====================================================
     */
    const solicitanteGlobal =
        await prisma.solicitante.findFirst({
            where: {
                email: {
                    equals:
                        email,

                    mode:
                        "insensitive",
                },

                isActive:
                    true,

                deletedAt:
                    null,

                deactivatedAt:
                    null,

                empresa: {
                    is: {
                        isActive:
                            true,

                        deactivatedAt:
                            null,
                    },
                },
            },
        });

    return solicitanteGlobal;
}

/* =========================
   SOFTWARE
========================= */

async function syncSoftwares(
    equipoId: number,
    softwares: EquipoAgentPayload["softwares"]
) {

    if (
        !softwares ||
        !Array.isArray(
            softwares
        )
    ) {
        return;
    }

    for (
        const [
            index,
            software,
        ]
        of softwares.entries()
    ) {

        const campos = {
            nombre:
                software.nombre,

            version:
                software.version,

            publisher:
                software.publisher,

            installDate:
                software.installDate,
        };


        const camposConNullByte =
            Object.entries(
                campos
            )
                .filter(
                    (
                        [
                            ,
                            value,
                        ]
                    ) =>
                        typeof value ===
                        "string" &&
                        value.includes(
                            "\u0000"
                        )
                )
                .map(
                    (
                        [
                            campo,
                        ]
                    ) =>
                        campo
                );


        if (
            camposConNullByte.length >
            0
        ) {

            console.warn(
                "[AGENTE][SOFTWARE] Byte NUL detectado",
                {
                    equipoId,

                    index,

                    campos:
                        camposConNullByte,

                    nombre:
                        cleanString(
                            software.nombre
                        ),
                }
            );
        }
    }


    /* =====================================================
       LIMPIAR SOFTWARES
    ===================================================== */

    const cleaned =
        softwares
            .map(
                (
                    software
                ) => {

                    const nombre =
                        cleanString(
                            software.nombre
                        );


                    /*
                     * Sin nombre no podemos considerar
                     * el registro un software válido.
                     */
                    if (
                        !nombre
                    ) {
                        return null;
                    }


                    return {
                        equipoId,

                        nombre,

                        version:
                            cleanString(
                                software.version
                            ) ??
                            "",

                        publisher:
                            cleanString(
                                software.publisher
                            ),

                        installDate:
                            dateOrNull(
                                cleanString(
                                    software.installDate
                                )
                            ),
                    };
                }
            )
            .filter(
                (
                    software
                ): software is {
                    equipoId: number;
                    nombre: string;
                    version: string;
                    publisher: string | null;
                    installDate: Date | null;
                } =>
                    software !== null
            );


    /*
     * Si el agente realmente envió una lista vacía,
     * significa que actualmente no detectó software.
     *
     * Conservamos el comportamiento actual:
     * limpiar los registros existentes.
     */
    if (
        cleaned.length === 0
    ) {

        await prisma
            .equipoSoftware
            .deleteMany({
                where: {
                    equipoId,
                },
            });

        return;
    }


    /* =====================================================
       ELIMINAR DUPLICADOS DEL MISMO PAYLOAD
    ===================================================== */

    const unique =
        Array.from(
            new Map(
                cleaned.map(
                    (
                        software
                    ) => [

                            `${software.nombre
                                .toLowerCase()}|${software.version
                                    .toLowerCase()}`,

                            software,
                        ]
                )
            ).values()
        );


    /* =====================================================
       SINCRONIZACIÓN ATÓMICA

       Si createMany falla, deleteMany también se revierte.
    ===================================================== */

    await prisma.$transaction(
        async (
            tx
        ) => {

            await tx
                .equipoSoftware
                .deleteMany({
                    where: {
                        equipoId,
                    },
                });


            await tx
                .equipoSoftware
                .createMany({
                    data:
                        unique,

                    skipDuplicates:
                        true,
                });
        }
    );
}

async function syncAdicionalesDetectados(
    equipoId: number,
    adicionales: EquipoAgentPayload["adicionalesDetectados"]
) {
    if (!Array.isArray(adicionales)) {
        return;
    }

    /*
     * Actualmente el agente solamente
     * sincroniza monitores.
     *
     * Las impresoras históricas existentes
     * en la base NO se eliminan.
     */
    const tiposPermitidos =
        new Set([
            "MONITOR",
        ]);

    const tiposRecibidos =
        adicionales
            .map(
                (item) =>
                    cleanString(
                        item.tipo
                    )
                        ?.toUpperCase() ??
                    null
            )
            .filter(
                (
                    tipo
                ): tipo is string =>
                    Boolean(tipo)
            );

    const payloadTraeMonitor =
        tiposRecibidos.some(
            (tipo) =>
                tipo ===
                "MONITOR"
        );

    const payloadTraeTiposNoPermitidos =
        tiposRecibidos.some(
            (tipo) =>
                !tiposPermitidos.has(
                    tipo
                )
        );

    const tiposIgnorados =
        adicionales
            .map(
                (item) =>
                    cleanString(
                        item.tipo
                    )
                        ?.toUpperCase() ??
                    null
            )
            .filter(
                (
                    tipo
                ): tipo is string =>
                    Boolean(
                        tipo &&
                        !tiposPermitidos.has(
                            tipo
                        )
                    )
            );

    if (
        tiposIgnorados.length >
        0
    ) {
        console.warn(
            `⚠️ Agente equipo ${equipoId} envió adicionales no permitidos:`,
            Array.from(
                new Set(
                    tiposIgnorados
                )
            )
        );
    }

    /* =====================================================
       LIMPIAR PAYLOAD
    ===================================================== */

    const cleaned =
        adicionales
            .map(
                (item) => {

                    const tipo =
                        cleanString(
                            item.tipo
                        )
                            ?.toUpperCase() ??
                        null;

                    if (
                        !tipo ||
                        !tiposPermitidos.has(
                            tipo
                        )
                    ) {
                        return null;
                    }

                    const descripcionRaw =
                        cleanString(
                            item.descripcion
                        );

                    const descripcion =
                        descripcionRaw
                            ?.replace(
                                /^\[AGENTE\]\s*/i,
                                ""
                            )
                            .trim() ||
                        tipo;

                    const serialAdicional =
                        normalizarSerialAdicionalAgente(
                            item.serialAdicional
                        );

                    const cantidadRaw =
                        numberOrNull(
                            item.cantidad
                        );

                    const cantidad =
                        cantidadRaw &&
                            cantidadRaw > 0
                            ? Math.trunc(
                                cantidadRaw
                            )
                            : 1;

                    const nombre =
                        cleanString(
                            item.nombre
                        );

                    const marca =
                        cleanString(
                            item.marca
                        );

                    const modelo =
                        cleanString(
                            item.modelo
                        );

                    const macAddress =
                        cleanString(
                            item.macAddress
                        );

                    const ipAddress =
                        cleanString(
                            item.ipAddress
                        );

                    const hostname =
                        cleanString(
                            item.hostname
                        );

                    const ubicacion =
                        cleanString(
                            item.ubicacion
                        );

                    return {
                        tipo,

                        nombre,
                        marca,
                        modelo,

                        descripcion,

                        cantidad,

                        serialAdicional,

                        macAddress,
                        ipAddress,
                        hostname,
                        ubicacion,
                    };
                }
            )
            .filter(
                (
                    item
                ): item is {
                    tipo: string;

                    nombre: string | null;
                    marca: string | null;
                    modelo: string | null;

                    descripcion: string;

                    cantidad: number;

                    serialAdicional: string | null;

                    macAddress: string | null;
                    ipAddress: string | null;
                    hostname: string | null;
                    ubicacion: string | null;
                } =>
                    Boolean(
                        item
                    )
            );

    /* =====================================================
       EVITAR REPETIDOS DEL MISMO PAYLOAD
    ===================================================== */

    const uniqueCleaned =
        Array.from(
            new Map(
                cleaned.map(
                    (item) => {

                        /*
                         * Con serial:
                         * identidad física global.
                         *
                         * Sin serial:
                         * identidad local aproximada
                         * por tipo + descripción.
                         */
                        const key =
                            item.serialAdicional
                                ? `SERIAL|${item.serialAdicional}`
                                : `DESC|${item.tipo}|${item.descripcion
                                    .trim()
                                    .toUpperCase()}`;

                        return [
                            key,
                            item,
                        ];
                    }
                )
            ).values()
        );

    /*
     * IDs de relaciones que corresponden
     * a la fotografía actual del agente.
     *
     * Las usaremos para eliminar solamente
     * relaciones AGENTE antiguas que ya no
     * aparecen en esta sincronización.
     */
    const relacionesActuales =
        new Set<number>();

    /* =====================================================
       SINCRONIZAR DISPOSITIVOS
    ===================================================== */

    for (
        const item
        of uniqueCleaned
    ) {

        let adicional:
            | {
                id: number;
                origen:
                "MANUAL" |
                "AGENTE";
            }
            | null =
            null;

        /* =================================================
           CASO 1 — TIENE SERIAL
        ================================================= */

        if (
            item.serialAdicional
        ) {
            adicional =
                await prisma.adicional.findUnique({
                    where: {
                        serialAdicional:
                            item.serialAdicional,
                    },

                    select: {
                        id:
                            true,

                        origen:
                            true,
                    },
                });

            /*
             * No existe:
             * crear dispositivo físico.
             */
            if (!adicional) {
                try {
                    adicional =
                        await prisma.adicional.create({
                            data: {
                                tipo:
                                    item.tipo,

                                nombre:
                                    item.nombre,

                                marca:
                                    item.marca,

                                modelo:
                                    item.modelo,

                                descripcion:
                                    item.descripcion,

                                cantidad:
                                    item.cantidad,

                                serialAdicional:
                                    item.serialAdicional,

                                macAddress:
                                    item.macAddress,

                                ipAddress:
                                    item.ipAddress,

                                hostname:
                                    item.hostname,

                                ubicacion:
                                    item.ubicacion,

                                origen:
                                    "AGENTE",

                                estado:
                                    "ASIGNADO",
                            },

                            select: {
                                id:
                                    true,

                                origen:
                                    true,
                            },
                        });

                } catch (error: any) {

                    /*
                     * Puede ocurrir que otro agente
                     * cree el mismo monitor justo
                     * entre nuestro findUnique()
                     * y el create().
                     */
                    if (
                        error?.code ===
                        "P2002"
                    ) {
                        adicional =
                            await prisma.adicional.findUnique({
                                where: {
                                    serialAdicional:
                                        item.serialAdicional,
                                },

                                select: {
                                    id:
                                        true,

                                    origen:
                                        true,
                                },
                            });

                        /*
                         * Si realmente era una colisión
                         * por serial, el registro debería
                         * existir ahora.
                         *
                         * Si no existe, entonces el P2002
                         * probablemente corresponde a otra
                         * restricción UNIQUE y no debemos
                         * ocultar el error.
                         */
                        if (!adicional) {
                            throw error;
                        }

                    } else {
                        throw error;
                    }
                }
            }

            /*
             * Existe y sigue siendo administrado
             * por el agente:
             *
             * podemos actualizar la información
             * detectada automáticamente.
             *
             * Si origen = MANUAL, NO modificamos
             * los datos corregidos por una persona.
             */
            else if (
                adicional.origen ===
                "AGENTE"
            ) {
                await prisma.adicional.update({
                    where: {
                        id:
                            adicional.id,
                    },

                    data: {
                        tipo:
                            item.tipo,

                        nombre:
                            item.nombre,

                        marca:
                            item.marca,

                        modelo:
                            item.modelo,

                        descripcion:
                            item.descripcion,

                        cantidad:
                            item.cantidad,

                        macAddress:
                            item.macAddress,

                        ipAddress:
                            item.ipAddress,

                        hostname:
                            item.hostname,

                        ubicacion:
                            item.ubicacion,

                        estado:
                            "ASIGNADO",
                    },
                });
            }
        }

        /* =================================================
           CASO 2 — NO TIENE SERIAL
        ================================================= */

        else {

            /*
             * Un dispositivo sin serial NO debe
             * compartirse globalmente por descripción.
             *
             * Buscamos solamente dentro de las
             * relaciones del equipo actual.
             */
            const existenteLocal =
                await prisma.adicionalEquipo.findFirst({
                    where: {
                        equipoId,

                        adicional: {
                            is: {
                                tipo:
                                    item.tipo,

                                descripcion: {
                                    equals:
                                        item.descripcion,

                                    mode:
                                        "insensitive",
                                },
                            },
                        },
                    },

                    select: {
                        adicional: {
                            select: {
                                id:
                                    true,

                                origen:
                                    true,
                            },
                        },
                    },
                });

            adicional =
                existenteLocal?.adicional ??
                null;

            if (!adicional) {
                adicional =
                    await prisma.adicional.create({
                        data: {
                            tipo:
                                item.tipo,

                            nombre:
                                item.nombre,

                            marca:
                                item.marca,

                            modelo:
                                item.modelo,

                            descripcion:
                                item.descripcion,

                            cantidad:
                                item.cantidad,

                            serialAdicional:
                                null,

                            macAddress:
                                item.macAddress,

                            ipAddress:
                                item.ipAddress,

                            hostname:
                                item.hostname,

                            ubicacion:
                                item.ubicacion,

                            origen:
                                "AGENTE",

                            estado:
                                "ASIGNADO",
                        },
                    });
            } else if (
                adicional.origen ===
                "AGENTE"
            ) {
                await prisma.adicional.update({
                    where: {
                        id:
                            adicional.id,
                    },

                    data: {
                        tipo:
                            item.tipo,

                        nombre:
                            item.nombre,

                        marca:
                            item.marca,

                        modelo:
                            item.modelo,

                        descripcion:
                            item.descripcion,

                        cantidad:
                            item.cantidad,

                        macAddress:
                            item.macAddress,

                        ipAddress:
                            item.ipAddress,

                        hostname:
                            item.hostname,

                        ubicacion:
                            item.ubicacion,

                        estado:
                            "ASIGNADO",
                    },
                });
            }
        }

        if (!adicional) {
            continue;
        }

        /* =================================================
    RELACIÓN ADICIONAL ↔ EQUIPO
 ================================================= */

        const relacion =
            await prisma.adicionalEquipo.upsert({
                where: {
                    adicionalId_equipoId: {
                        adicionalId:
                            adicional.id,

                        equipoId,
                    },
                },

                /*
                 * Si la relación ya existe,
                 * no modificamos nada.
                 *
                 * Así se conserva, por ejemplo,
                 * origen = MANUAL.
                 */
                update: {},

                create: {
                    adicionalId:
                        adicional.id,

                    equipoId,

                    origen:
                        "AGENTE",
                },

                select: {
                    id:
                        true,
                },
            });

        relacionesActuales.add(
            relacion.id
        );

    }

    /*
 * Compatibilidad con versiones antiguas del agente.
 *
 * Si el agente envió adicionales, pero ninguno es un
 * MONITOR y sí existen tipos antiguos/no permitidos
 * como IMPRESORA, no interpretamos el payload como
 * "el equipo ya no tiene monitores".
 *
 * En ese escenario simplemente ignoramos esos
 * adicionales antiguos y conservamos las relaciones
 * de monitores existentes.
 */
    if (
        adicionales.length > 0 &&
        !payloadTraeMonitor &&
        payloadTraeTiposNoPermitidos
    ) {
        return;
    }

    /* =====================================================
       ELIMINAR RELACIONES AGENTE OBSOLETAS
    ===================================================== */

    /*
     * IMPORTANTE:
     *
     * Ya NO eliminamos el dispositivo físico.
     *
     * Solamente eliminamos relaciones AGENTE del
     * EQUIPO ACTUAL para monitores que el agente
     * dejó de detectar.
     *
     * Esto permite que un Adicional siga asociado
     * a otros equipos.
     */
    const relacionesAgenteActuales =
        await prisma.adicionalEquipo.findMany({
            where: {
                equipoId,

                origen:
                    "AGENTE",

                adicional: {
                    is: {
                        tipo: {
                            in:
                                Array.from(
                                    tiposPermitidos
                                ),
                        },
                    },
                },
            },

            select: {
                id:
                    true,

                adicionalId:
                    true,
            },
        });

    const relacionesEliminar =
        relacionesAgenteActuales.filter(
            (relacion) =>
                !relacionesActuales.has(
                    relacion.id
                )
        );

    if (
        relacionesEliminar.length >
        0
    ) {
        await prisma.adicionalEquipo.deleteMany({
            where: {
                id: {
                    in:
                        relacionesEliminar.map(
                            (
                                relacion
                            ) =>
                                relacion.id
                        ),
                },
            },
        });
    }

    /* =====================================================
       LIMPIAR ADICIONALES AGENTE HUÉRFANOS
    ===================================================== */

    /*
     * Si un monitor creado por el agente ya no
     * tiene relación con ningún equipo, se puede
     * eliminar.
     *
     * JAMÁS eliminamos aquí un adicional MANUAL.
     */
    const posiblesHuerfanos =
        Array.from(
            new Set(
                relacionesEliminar.map(
                    (
                        relacion
                    ) =>
                        relacion.adicionalId
                )
            )
        );

    for (
        const adicionalId
        of posiblesHuerfanos
    ) {
        const adicional =
            await prisma.adicional.findUnique({
                where: {
                    id:
                        adicionalId,
                },

                select: {
                    origen:
                        true,

                    _count: {
                        select: {
                            equipos:
                                true,
                        },
                    },
                },
            });

        if (
            adicional?.origen ===
            "AGENTE" &&
            adicional._count.equipos ===
            0
        ) {
            await prisma.adicional.delete({
                where: {
                    id:
                        adicionalId,
                },
            });
        }
    }
}

type AgentAuditChange = {
    before: unknown;
    after: unknown;
};

type AgentAuditChanges = Record<string, AgentAuditChange>;

function auditValuesEqual(before: unknown, after: unknown): boolean {
    if (before instanceof Date && after instanceof Date) {
        return before.getTime() === after.getTime();
    }

    if (before instanceof Date && typeof after === "string") {
        const parsedAfter = new Date(after);

        return (
            !Number.isNaN(parsedAfter.getTime()) &&
            before.getTime() === parsedAfter.getTime()
        );
    }

    if (after instanceof Date && typeof before === "string") {
        const parsedBefore = new Date(before);

        return (
            !Number.isNaN(parsedBefore.getTime()) &&
            parsedBefore.getTime() === after.getTime()
        );
    }

    return JSON.stringify(before ?? null) === JSON.stringify(after ?? null);
}

function addAgentAuditChange(
    changes: AgentAuditChanges,
    field: string,
    before: unknown,
    after: unknown
) {
    if (auditValuesEqual(before, after)) {
        return;
    }

    changes[field] = {
        before: before ?? null,
        after: after ?? null,
    };
}

/* Hostname sugerido para la respuesta al agente: si falla, no interrumpe el envío */
async function hostnameSugeridoParaAgente(idEquipo: number) {
    try {
        const r = await obtenerHostnameSugerido(idEquipo);

        return r
            ? {
                actual: r.actual,
                sugerido: r.sugerido,
                coincide: r.coincide,
                motivo: r.motivo,
            }
            : null;
    } catch (error) {
        console.error("⚠️ Hostname sugerido (agente):", error);
        return null;
    }
}

/* =========================
   POST /api/equipos/agent/inventory
========================= */

export async function receiveEquipoAgentInventory(req: Request, res: Response) {
    try {
        /* Token del equipo (agente >= 12.1) o key global (agentes antiguos) */
        const autenticacion = await autenticarAgente(req);

        if (!autenticacion) {
            res.status(401).json({
                ok: false,
                error: "No autorizado",
            });
            return;
        }

        const body = req.body as EquipoAgentPayload;

        const source = cleanString(body.source) ?? "AGENT";
        const isAgentSync = source === "AGENT";

        const platform =
            cleanString(body.platform)?.toUpperCase() === "MACOS"
                ? "MACOS"
                : "WINDOWS";

        const tecnicoInstaladorEmail =
            cleanString(body.tecnicoInstaladorEmail)?.toLowerCase() ??
            cleanString(body.tecnicoEmail)?.toLowerCase() ??
            null;

        const usuarioWindowsEjecutor = cleanString(body.usuarioWindowsEjecutor);
        const taskUserConfigurado = cleanString(body.taskUserConfigurado);

        const usuarioMacEjecutor = cleanString(body.usuarioMacEjecutor);
        const launchdLabel = cleanString(body.launchdLabel);
        const fileVaultEstado = cleanString(body.fileVaultEstado);

        const usuarioSistemaEjecutor =
            platform === "MACOS"
                ? usuarioMacEjecutor
                : usuarioWindowsEjecutor;

        const tecnicoInstalador = tecnicoInstaladorEmail
            ? await prisma.tecnico.findFirst({
                where: {
                    email: {
                        equals: tecnicoInstaladorEmail,
                        mode: "insensitive",
                    },
                    status: true,
                },
                select: {
                    id_tecnico: true,
                    nombre: true,
                    email: true,
                },
            })
            : null;

        const serialRecibido = cleanString(body.serial)?.toUpperCase() ?? null;

        /*
         * Los agentes antiguos envían el serial genérico de la BIOS de los
         * equipos armados (mezclaba varios PC en un mismo equipo): se ignora.
         */
        const serial =
            serialRecibido && !esIdentificadorGenerico(serialRecibido)
                ? serialRecibido
                : null;

        const hardwareIdRecibido = cleanString(body.hardwareId)?.toUpperCase() ?? null;

        const hardwareId =
            hardwareIdRecibido && !esIdentificadorGenerico(hardwareIdRecibido)
                ? hardwareIdRecibido
                : null;

        /* Armado: lo informa el agente >= 12, o el serial de BIOS recibido era genérico */
        const esEquipoArmado =
            boolFromUnknown(body.esEquipoArmado) ||
            (serialRecibido !== null && serial === null);

        /* Notebook: el agente detectó una batería interna (no una UPS). Un armado tiene prioridad. */
        const esNotebookPorBateria =
            !esEquipoArmado &&
            boolFromUnknown(body.bateriaPresente) &&
            !esBateriaDeUps(body.bateriaNombre, body.bateriaFabricante);
        const hostname = cleanString(body.hostname);

        const solicitanteEmail =
            normalizeEmailFromUnknown(
                body.solicitanteEmail
            );

        const solicitanteEmailFuente =
            cleanString(body.solicitanteEmailFuente) ?? null;

        const conflictoCorreos = boolFromUnknown(body.conflictoCorreos);

        const correoSeleccionadoPorTecnico = boolFromUnknown(
            body.correoSeleccionadoPorTecnico
        );

        const seleccionManualPersistida =
            boolFromUnknown(
                body.seleccionManualPersistida
            );

        const requiereRevisionSolicitanteAgente =
            boolFromUnknown(
                body.requiereRevisionSolicitante
            );

        const emailsDetectados =
            Array.isArray(
                body.emailsDetectados
            )
                ? body.emailsDetectados
                    .map(
                        (
                            item
                        ) => {
                            const email =
                                normalizeEmailFromUnknown(
                                    item.email
                                );

                            return {
                                email,

                                source:
                                    cleanString(
                                        item.source
                                    ) ??
                                    null,

                                dominio:
                                    getEmailDomain(
                                        email
                                    ),
                            };
                        }
                    )
                    .filter(
                        (
                            item
                        ) =>
                            Boolean(
                                item.email
                            )
                    )
                : [];

        const dominioEmpresa =
            getEmailDomain(solicitanteEmail) ??
            cleanString(body.dominioEmpresa)?.toLowerCase() ??
            null;

        if (!serial && !hostname) {
            res.status(400).json({
                ok: false,
                error: "Debe venir serial o hostname",
            });
            return;
        }

        const empresaDetectada = await resolveEmpresaFromAgent({
            ...body,
            solicitanteEmail,
            dominioEmpresa,
        });

        const solicitanteDetectado = await resolveSolicitanteFromAgent(
            {
                ...body,
                solicitanteEmail,
            },
            empresaDetectada?.id_empresa ?? null
        );

        const empresaSolicitanteDetectado =
            solicitanteDetectado?.empresaId
                ? await prisma.empresa.findFirst({
                    where: {
                        id_empresa:
                            solicitanteDetectado.empresaId,

                        isActive:
                            true,

                        deactivatedAt:
                            null,
                    },

                    select: {
                        id_empresa:
                            true,
                    },
                })
                : null;

        const marca = cleanString(body.marca) ?? "Sin marca";
        const modelo = cleanString(body.modelo) ?? "Sin modelo";

        const ramGb = numberOrNull(body.ramGb);
        const diskTotalGb = numberOrNull(body.diskTotalGb);
        const diskFreeGb = numberOrNull(body.diskFreeGb);

        const osName = cleanString(body.osName);
        const osVersion = cleanString(body.osVersion);
        const osBuild = cleanString(body.osBuild);

        let equipo: any = null;

        /*
         * Token ya asociado a un equipo: se actualiza ESE equipo, sin buscar por
         * serial / hardwareId / hostname (un token no puede escribir en otro equipo).
         */
        if (autenticacion.tipo === "TOKEN" && autenticacion.equipoId) {
            equipo = await prisma.equipo.findFirst({
                where: { id_equipo: autenticacion.equipoId },
                include: {
                    solicitante: {
                        select: {
                            id_solicitante: true,
                            nombre: true,
                            email: true,
                            empresaId: true,
                            deletedAt: true,
                            deactivatedAt: true,
                            isActive: true,
                        },
                    },
                },
            });

            if (!equipo) {
                res.status(401).json({
                    ok: false,
                    error: "El equipo del token ya no existe en el CRM. Reinstale el agente con un código de instalación.",
                });
                return;
            }
        }

        if (!equipo && serial) {
            equipo =
                await prisma.equipo.findFirst({
                    where: {
                        serial: {
                            equals:
                                serial,

                            mode:
                                "insensitive",
                        },
                    },

                    include: {
                        solicitante: {
                            select: {
                                id_solicitante:
                                    true,

                                nombre:
                                    true,

                                email:
                                    true,

                                empresaId:
                                    true,

                                deletedAt:
                                    true,

                                deactivatedAt:
                                    true,

                                isActive:
                                    true,
                            },
                        },
                    },
                });
        }

        /* Sin coincidencia por serial: se busca por el identificador de hardware */
        if (!equipo && hardwareId) {
            equipo = await prisma.equipo.findFirst({
                where: {
                    hardwareId,
                },
                orderBy: {
                    id_equipo: "asc",
                },
                include: {
                    solicitante: {
                        select: {
                            id_solicitante: true,
                            nombre: true,
                            email: true,
                            empresaId: true,
                            deletedAt: true,
                            deactivatedAt: true,
                            isActive: true,
                        },
                    },
                },
            });
        }

        if (!equipo && hostname && empresaDetectada?.id_empresa) {
            equipo = await prisma.equipo.findFirst({
                where: {
                    hostname,
                    empresaId: empresaDetectada.id_empresa,
                    deletedAt: null,
                },
                include: {
                    solicitante: {
                        select: {
                            id_solicitante: true,
                            nombre: true,
                            email: true,
                            empresaId: true,
                            deletedAt: true,
                            isActive: true,
                            deactivatedAt: true,
                        },
                    },
                },
            });
        }

        /*
 * Key global contra un equipo que ya tuvo token: se rechaza ANTES de
 * modificar nada. Así un token revocado no se reemplaza con la key antigua.
 */
        if (
            autenticacion.tipo === "KEY_GLOBAL" &&
            equipo &&
            (await equipoTuvoToken(equipo.id_equipo))
        ) {
            res.status(403).json({ ok: false, error: MENSAJE_KEY_GLOBAL_RECHAZADA });
            return;
        }

        const solicitanteActualId = equipo?.idSolicitante ?? null;
        const solicitanteActual = equipo?.solicitante ?? null;

        const solicitanteDetectadoId =
            solicitanteDetectado?.id_solicitante ?? null;

        const solicitanteDetectadoEmailFinal =
            solicitanteEmail ?? equipo?.solicitanteDetectadoEmail ?? null;

        const solicitanteDetectadoIdFinal =
            solicitanteDetectadoId ?? equipo?.solicitanteDetectadoId ?? null;

        const fuenteConfiable =
            solicitanteEmailFuente ===
            "OutlookProfile" ||
            solicitanteEmailFuente ===
            "OfficeIdentity" ||
            solicitanteEmailFuente ===
            "UPN" ||
            solicitanteEmailFuente ===
            "MacInstallerConfig";

        const fuenteConfiableParaAsignar =
            !requiereRevisionSolicitanteAgente &&
            (
                correoSeleccionadoPorTecnico ||
                seleccionManualPersistida ||
                fuenteConfiable
            );

        const solicitanteDetectadoBaseValido =
            Boolean(
                solicitanteDetectadoId &&
                solicitanteDetectado &&

                solicitanteDetectado.deletedAt ===
                null &&

                solicitanteDetectado.deactivatedAt ===
                null &&

                solicitanteDetectado.isActive ===
                true &&

                empresaSolicitanteDetectado &&

                fuenteConfiableParaAsignar
            );

        const empresaIdActual =
            equipo?.empresaId ??
            equipo?.solicitante?.empresaId ??
            null;

        const empresaIdDetectada =
            empresaSolicitanteDetectado?.id_empresa ??
            empresaDetectada?.id_empresa ??
            null;

        const empresaIdFinal =
            solicitanteDetectadoBaseValido
                ? empresaIdDetectada ?? null
                : empresaIdActual ?? empresaIdDetectada ?? null;

        const solicitanteActualValido =
            Boolean(
                solicitanteActualId &&
                solicitanteActual &&

                solicitanteActual.deletedAt ===
                null &&

                solicitanteActual.deactivatedAt ===
                null &&

                solicitanteActual.isActive ===
                true &&

                (
                    !empresaIdFinal ||
                    solicitanteActual.empresaId ===
                    empresaIdFinal
                )
            );

        const solicitanteDetectadoValido =
            Boolean(
                solicitanteDetectadoId &&
                solicitanteDetectado &&

                solicitanteDetectado.deletedAt ===
                null &&

                solicitanteDetectado.deactivatedAt ===
                null &&

                solicitanteDetectado.isActive ===
                true &&

                empresaSolicitanteDetectado &&

                (
                    !empresaIdFinal ||
                    solicitanteDetectado.empresaId ===
                    empresaIdFinal
                ) &&

                fuenteConfiableParaAsignar
            );

        let idSolicitanteFinal:
            number | null =
            null;

        let requiereRevisionSolicitante =
            false;

        let motivoRevisionSolicitante:
            string | null =
            null;


        /*
         * =====================================================
         * CASO 1:
         * EL AGENTE DECLARÓ EXPLÍCITAMENTE QUE HAY AMBIGÜEDAD
         * =====================================================
         */
        if (
            requiereRevisionSolicitanteAgente
        ) {

            idSolicitanteFinal =
                solicitanteActualValido
                    ? solicitanteActualId
                    : null;

            requiereRevisionSolicitante =
                true;

            motivoRevisionSolicitante =
                "El agente detectó un cambio de identidad ambiguo. " +
                "Se mantiene el solicitante actual hasta revisión manual.";

        }


        /*
         * =====================================================
         * CASO 2:
         * NUEVA IDENTIDAD VÁLIDA Y CONFIABLE
         * =====================================================
         */
        else if (
            solicitanteDetectadoValido &&
            solicitanteDetectadoId
        ) {

            idSolicitanteFinal =
                solicitanteDetectadoId;

            requiereRevisionSolicitante =
                false;

            motivoRevisionSolicitante =
                null;
        }


        /*
         * =====================================================
         * CASO 3:
         * CONFLICTO DETECTADO POR COMPATIBILIDAD
         * CON AGENTES ANTERIORES
         * =====================================================
         */
        else if (
            conflictoCorreos &&
            !correoSeleccionadoPorTecnico &&
            solicitanteDetectadoId
        ) {

            idSolicitanteFinal =
                solicitanteActualValido
                    ? solicitanteActualId
                    : null;

            requiereRevisionSolicitante =
                true;

            motivoRevisionSolicitante =
                "El agente detectó correos o dominios distintos entre " +
                "las fuentes del equipo. Se requiere revisión manual " +
                "antes de cambiar el solicitante.";

        }


        /*
         * =====================================================
         * CASO 4:
         * CONSERVAR SOLICITANTE ACTUAL
         * =====================================================
         */
        else if (
            solicitanteActualValido
        ) {

            idSolicitanteFinal =
                solicitanteActualId;

        }


        /*
         * =====================================================
         * CASO 5:
         * NO EXISTE SOLICITANTE UTILIZABLE
         * =====================================================
         */
        else {

            idSolicitanteFinal =
                null;

            requiereRevisionSolicitante =
                true;

            if (
                solicitanteActualId
            ) {

                motivoRevisionSolicitante =
                    "El solicitante asignado no pertenece a la empresa " +
                    "detectada o no es válido, y el agente no detectó " +
                    "un email real.";

            }
            else {

                motivoRevisionSolicitante =
                    "El agente no detectó un email real para asignar solicitante.";
            }
        }

        /*
   * Revisión ya confirmada a mano desde la ficha: no se vuelve a pedir
   * mientras el solicitante siga siendo el confirmado y el agente
   * detecte el mismo correo (si detecta otro, el aviso vuelve).
   */
        const correoComparable = (valor: unknown) =>
            typeof valor === "string" ? valor.trim().toLowerCase() : "";

        if (
            requiereRevisionSolicitante &&
            equipo?.solicitanteConfirmadoAt &&
            idSolicitanteFinal !== null &&
            idSolicitanteFinal === equipo.solicitanteConfirmadoId &&
            correoComparable(solicitanteDetectadoEmailFinal) ===
            correoComparable(equipo.solicitanteConfirmadoEmail)
        ) {
            requiereRevisionSolicitante = false;
            motivoRevisionSolicitante = null;
        }

        const equipoUpdateData: any = {
            lastSeenAt: new Date(),
            agenteActivo: true,
            estadoAgente: "ACTIVO",
            deletedAt: null,

            requiereRevisionSolicitante,
            solicitanteDetectadoEmail: solicitanteDetectadoEmailFinal,
            solicitanteDetectadoId: solicitanteDetectadoIdFinal,
            motivoRevisionSolicitante,
        };

        if (serial) equipoUpdateData.serial = serial;
        if (hardwareId) equipoUpdateData.hardwareId = hardwareId;

        /* Equipo armado: solo se corrige el tipo si sigue como GENERICO (no pisa un tipo elegido a mano) */
        if (esEquipoArmado && equipo && equipo.tipo === "GENERICO") {
            equipoUpdateData.tipo = "EQUIPO_ARMADO";
        }
        else if (esNotebookPorBateria && equipo && equipo.tipo === "GENERICO") {
            equipoUpdateData.tipo = "NOTEBOOK";
        }
        if (hostname) equipoUpdateData.hostname = hostname;

        if (marca) equipoUpdateData.marca = marca;
        if (modelo) equipoUpdateData.modelo = modelo;

        const procesador = cleanString(body.procesador);
        if (procesador) equipoUpdateData.procesador = procesador;

        const ramResumen = cleanString(body.ramResumen);
        const ramText = ramResumen ?? buildRamText(ramGb);

        if (ramText) equipoUpdateData.ram = ramText;
        if (ramGb !== null) equipoUpdateData.ramGb = ramGb;

        const diskText = buildDiskText(diskTotalGb, diskFreeGb);
        if (diskText) equipoUpdateData.disco = diskText;
        if (diskTotalGb !== null) equipoUpdateData.diskTotalGb = diskTotalGb;
        if (diskFreeGb !== null) equipoUpdateData.diskFreeGb = diskFreeGb;

        const usuarioActual = cleanString(body.usuarioActual);
        if (usuarioActual) equipoUpdateData.usuarioActual = usuarioActual;

        const dominio = cleanString(body.dominio);
        if (dominio) equipoUpdateData.dominio = dominio;

        const localIp = cleanString(body.localIp);
        if (localIp) equipoUpdateData.localIp = localIp;

        const publicIp = cleanString(body.publicIp);
        if (publicIp) equipoUpdateData.publicIp = publicIp;

        const macAddress = cleanString(body.macAddress);
        if (macAddress) equipoUpdateData.macAddress = macAddress;

        const hasMacWifiField = Object.prototype.hasOwnProperty.call(body, "macWifi");
        const hasMacEthernetField = Object.prototype.hasOwnProperty.call(body, "macEthernet");

        const macWifi = cleanString(body.macWifi);
        const macEthernet = cleanString(body.macEthernet);


        const lastBootAt = dateOrNull(body.lastBootAt);
        if (lastBootAt) equipoUpdateData.lastBootAt = lastBootAt;

        const uptimeText = cleanString(body.uptimeText);
        const uptimeSeconds = numberOrNull(body.uptimeSeconds);

        const agenteVersion = cleanString(body.agenteVersion);
        if (agenteVersion) equipoUpdateData.agenteVersion = agenteVersion;

        if (empresaIdFinal) {
            equipoUpdateData.empresaId = empresaIdFinal;
        }

        if (idSolicitanteFinal) {
            equipoUpdateData.idSolicitante = idSolicitanteFinal;
        } else if (solicitanteActualId && !solicitanteActualValido) {
            equipoUpdateData.idSolicitante = null;
        }

        let fueCreadoPorAgente = false;
        let equipoAntesUpdate = equipo;

        if (equipo) {
            equipo =
                await prismaBase.equipo.update({
                    where: {
                        id_equipo:
                            equipo.id_equipo,
                    },

                    data:
                        equipoUpdateData,
                });

        } else {

            const serialForCreate =
                serial ??
                (
                    hostname
                        ? `AGENT-${hostname}-${empresaIdFinal ?? "SIN-EMPRESA"}`
                        : `AGENT-${Date.now()}`
                );

            try {
                equipo =
                    await prismaBase.equipo.create({
                        data: {
                            ...equipoUpdateData,

                            serial:
                                serialForCreate,

                            marca,
                            modelo,

                            tipo:
                                esEquipoArmado
                                    ? "EQUIPO_ARMADO"
                                    : esNotebookPorBateria
                                        ? "NOTEBOOK"
                                        : "GENERICO",

                            propiedad:
                                "Empresa",
                        },
                    });

                /*
                 * Solamente es CREATE si realmente
                 * prisma.equipo.create() tuvo éxito.
                 */
                fueCreadoPorAgente =
                    true;

            } catch (error: any) {

                /*
                 * Protección ante concurrencia o
                 * colisión por índice UNIQUE upper(serial).
                 */
                if (
                    error?.code ===
                    "P2002"
                ) {
                    const equipoExistente =
                        await prisma.equipo.findFirst({
                            where: {
                                serial: {
                                    equals:
                                        serialForCreate,

                                    mode:
                                        "insensitive",
                                },
                            },

                            include: {
                                solicitante: {
                                    select: {
                                        id_solicitante:
                                            true,

                                        nombre:
                                            true,

                                        email:
                                            true,

                                        empresaId:
                                            true,

                                        deletedAt:
                                            true,

                                        deactivatedAt:
                                            true,

                                        isActive:
                                            true,
                                    },
                                },
                            },
                        });

                    if (!equipoExistente) {
                        throw error;
                    }

                    /*
                     * Guardamos el estado anterior
                     * para auditoría.
                     */
                    equipoAntesUpdate =
                        equipoExistente;

                    equipo =
                        await prismaBase.equipo.update({
                            where: {
                                id_equipo:
                                    equipoExistente.id_equipo,
                            },

                            data:
                                equipoUpdateData,
                        });

                    /*
                     * Era un equipo ya existente,
                     * por lo tanto NO fue creado.
                     */
                    fueCreadoPorAgente =
                        false;

                } else {
                    throw error;
                }
            }
        }

        const soTexto = buildSoText(osName, osVersion, osBuild);
        const fechaRevisionAgente = formatFechaRevisionChileISO();

        const detalleAntesUpdate =
            equipo?.id_equipo
                ? await prisma.detalleEquipo.findUnique({
                    where: {
                        idEquipo:
                            equipo.id_equipo,
                    },

                    select: {
                        // OneDrive
                        oneDrive: true,
                        oneDriveEstado: true,
                        oneDriveInstalado: true,
                        oneDriveEnEjecucion: true,
                        oneDriveOperativo: true,
                        oneDriveVersion: true,
                        oneDriveUsuario: true,

                        // Batería
                        bateriaPresente: true,
                        bateriaCantidad: true,
                        bateriaCargaPorcentaje: true,

                        bateriaCapacidadDisenoMWh:
                            true,

                        bateriaCapacidadCompletaMWh:
                            true,

                        bateriaSaludPorcentaje:
                            true,

                        bateriaDesgastePorcentaje:
                            true,

                        bateriaCiclos: true,
                        bateriaEstado: true,
                        bateriaNombre: true,
                        bateriaFabricante: true,
                        bateriaSerial: true,
                        bateriaQuimica: true,
                        bateriaAdvertencia: true,
                    },
                })
                : null;

        const hasOneDriveInstalado = Object.prototype.hasOwnProperty.call(
            body,
            "oneDriveInstalado"
        );
        const hasOneDriveEnEjecucion = Object.prototype.hasOwnProperty.call(
            body,
            "oneDriveEnEjecucion"
        );
        const hasOneDriveOperativo = Object.prototype.hasOwnProperty.call(
            body,
            "oneDriveOperativo"
        );

        const oneDrive = cleanString(body.oneDrive);
        const oneDriveEstado = cleanString(body.oneDriveEstado);
        const oneDriveInstalado = hasOneDriveInstalado
            ? boolFromUnknown(body.oneDriveInstalado)
            : null;
        const oneDriveEnEjecucion = hasOneDriveEnEjecucion
            ? boolFromUnknown(body.oneDriveEnEjecucion)
            : null;
        const oneDriveOperativo = hasOneDriveOperativo
            ? boolFromUnknown(body.oneDriveOperativo)
            : null;
        const oneDriveVersion = cleanString(body.oneDriveVersion);
        const oneDriveUsuario = cleanString(body.oneDriveUsuario);
        const oneDriveDetalle =
            body.oneDriveDetalle && typeof body.oneDriveDetalle === "object"
                ? body.oneDriveDetalle
                : undefined;

        /*
* =====================================================
* BATERÍA
* =====================================================
*
* Es importante comprobar si el campo existe.
*
* Así, agentes antiguos que todavía no envían
* información de batería NO borrarán datos ya
* guardados por una versión nueva.
*/

        const hasBateriaPayload =
            Object.prototype.hasOwnProperty.call(
                body,
                "bateriaPresente"
            );

        const bateriaPresente =
            hasBateriaPayload
                ? boolFromUnknown(
                    body.bateriaPresente
                )
                : null;

        const bateriaCantidad =
            numberOrNull(
                body.bateriaCantidad
            );

        const bateriaCargaPorcentaje =
            numberOrNull(
                body.bateriaCargaPorcentaje
            );

        const bateriaCapacidadDisenoMWh =
            numberOrNull(
                body.bateriaCapacidadDisenoMWh
            );

        const bateriaCapacidadCompletaMWh =
            numberOrNull(
                body.bateriaCapacidadCompletaMWh
            );

        const bateriaSaludPorcentaje =
            numberOrNull(
                body.bateriaSaludPorcentaje
            );

        const bateriaDesgastePorcentaje =
            numberOrNull(
                body.bateriaDesgastePorcentaje
            );

        const bateriaCiclos =
            numberOrNull(
                body.bateriaCiclos
            );

        const bateriaEstado =
            cleanString(
                body.bateriaEstado
            );

        const bateriaNombre =
            cleanString(
                body.bateriaNombre
            );

        const bateriaFabricante =
            cleanString(
                body.bateriaFabricante
            );

        const bateriaSerial =
            cleanString(
                body.bateriaSerial
            );

        const bateriaQuimica =
            cleanString(
                body.bateriaQuimica
            );

        const bateriaAdvertencia =
            cleanString(
                body.bateriaAdvertencia
            );

        const detalleDespuesUpdate = await prisma.detalleEquipo.upsert({
            where: {
                idEquipo: equipo.id_equipo,
            },
            update: {
                ...(soTexto ? { so: soTexto } : {}),

                ...(hasMacWifiField
                    ? { macWifi: macWifi ?? null }
                    : {}),

                ...(hasMacEthernetField
                    ? { redEthernet: macEthernet ?? null }
                    : {}),

                antivirusNombre: cleanString(body.antivirusNombre),
                antivirusActivo: boolOrNull(body.antivirusActivo),
                firewallActivo: boolOrNull(body.firewallActivo),
                bitlockerEstado:
                    platform === "MACOS"
                        ? fileVaultEstado
                        : cleanString(body.bitlockerEstado),
                windowsUpdate: cleanString(body.windowsUpdate),
                revisado: fechaRevisionAgente,

                ...(cleanString(body.tipoDd)
                    ? { tipoDd: cleanString(body.tipoDd) }
                    : {}),
                ...(cleanString(body.estadoAlm)
                    ? { estadoAlm: cleanString(body.estadoAlm) }
                    : {}),
                ...(cleanString(body.office)
                    ? { office: cleanString(body.office) }
                    : {}),
                ...(cleanString(body.teamViewer)
                    ? { teamViewer: cleanString(body.teamViewer) }
                    : {}),
                ...(oneDrive ? { oneDrive } : {}),
                ...(oneDriveEstado ? { oneDriveEstado } : {}),
                ...(hasOneDriveInstalado ? { oneDriveInstalado } : {}),
                ...(hasOneDriveEnEjecucion ? { oneDriveEnEjecucion } : {}),
                ...(hasOneDriveOperativo ? { oneDriveOperativo } : {}),
                ...(oneDriveVersion ? { oneDriveVersion } : {}),
                ...(oneDriveUsuario ? { oneDriveUsuario } : {}),
                ...(oneDriveDetalle !== undefined ? { oneDriveDetalle } : {}),

                ...(hasBateriaPayload
                    ? {
                        bateriaPresente,

                        bateriaCantidad:
                            bateriaCantidad !== null
                                ? Math.trunc(
                                    bateriaCantidad
                                )
                                : null,

                        bateriaCargaPorcentaje:
                            bateriaCargaPorcentaje !== null
                                ? Math.trunc(
                                    bateriaCargaPorcentaje
                                )
                                : null,

                        bateriaCapacidadDisenoMWh:
                            bateriaCapacidadDisenoMWh !== null
                                ? Math.trunc(
                                    bateriaCapacidadDisenoMWh
                                )
                                : null,

                        bateriaCapacidadCompletaMWh:
                            bateriaCapacidadCompletaMWh !== null
                                ? Math.trunc(
                                    bateriaCapacidadCompletaMWh
                                )
                                : null,

                        bateriaSaludPorcentaje,

                        bateriaDesgastePorcentaje,

                        bateriaCiclos:
                            bateriaCiclos !== null
                                ? Math.trunc(
                                    bateriaCiclos
                                )
                                : null,

                        bateriaEstado,

                        bateriaNombre,
                        bateriaFabricante,
                        bateriaSerial,
                        bateriaQuimica,
                        bateriaAdvertencia,
                    }
                    : {}),
            },
            create: {
                idEquipo: equipo.id_equipo,
                so: soTexto,

                // IMPORTANTE:
                // macWifi va al campo MAC WiFi.
                // macEthernet va al campo redEthernet, que en el front se muestra como MAC Ethernet.
                // localIp NO se guarda aquí.
                macWifi: macWifi ?? null,
                redEthernet: macEthernet ?? null,

                revisado: fechaRevisionAgente,

                antivirusNombre: cleanString(body.antivirusNombre),
                antivirusActivo: boolOrNull(body.antivirusActivo),
                firewallActivo: boolOrNull(body.firewallActivo),
                bitlockerEstado:
                    platform === "MACOS"
                        ? fileVaultEstado
                        : cleanString(body.bitlockerEstado),
                windowsUpdate: cleanString(body.windowsUpdate),

                tipoDd: cleanString(body.tipoDd),
                estadoAlm: cleanString(body.estadoAlm),
                office: cleanString(body.office),
                teamViewer: cleanString(body.teamViewer),

                oneDrive,
                oneDriveEstado,
                oneDriveInstalado,
                oneDriveEnEjecucion,
                oneDriveOperativo,
                oneDriveVersion,
                oneDriveUsuario,
                oneDriveDetalle,

                bateriaPresente:
                    hasBateriaPayload
                        ? bateriaPresente
                        : null,

                bateriaCantidad:
                    bateriaCantidad !== null
                        ? Math.trunc(
                            bateriaCantidad
                        )
                        : null,

                bateriaCargaPorcentaje:
                    bateriaCargaPorcentaje !== null
                        ? Math.trunc(
                            bateriaCargaPorcentaje
                        )
                        : null,

                bateriaCapacidadDisenoMWh:
                    bateriaCapacidadDisenoMWh !== null
                        ? Math.trunc(
                            bateriaCapacidadDisenoMWh
                        )
                        : null,

                bateriaCapacidadCompletaMWh:
                    bateriaCapacidadCompletaMWh !== null
                        ? Math.trunc(
                            bateriaCapacidadCompletaMWh
                        )
                        : null,

                bateriaSaludPorcentaje,

                bateriaDesgastePorcentaje,

                bateriaCiclos:
                    bateriaCiclos !== null
                        ? Math.trunc(
                            bateriaCiclos
                        )
                        : null,

                bateriaEstado,

                bateriaNombre,
                bateriaFabricante,
                bateriaSerial,
                bateriaQuimica,
                bateriaAdvertencia,
            },
        });

        const agentAuditChanges: AgentAuditChanges = {};

        if (fueCreadoPorAgente) {
            addAgentAuditChange(
                agentAuditChanges,
                "origen",
                null,
                platform === "MACOS"
                    ? "MACOS_AGENT"
                    : "WINDOWS_AGENT"
            );

            addAgentAuditChange(
                agentAuditChanges,
                "accionAgente",
                null,
                "EQUIPO_CREADO"
            );

            addAgentAuditChange(
                agentAuditChanges,
                "serial",
                null,
                equipo.serial ?? serial
            );

            addAgentAuditChange(
                agentAuditChanges,
                "marca",
                null,
                equipo.marca ?? marca
            );

            addAgentAuditChange(
                agentAuditChanges,
                "modelo",
                null,
                equipo.modelo ?? modelo
            );

            addAgentAuditChange(
                agentAuditChanges,
                "hostname",
                null,
                equipo.hostname ?? hostname
            );

            addAgentAuditChange(
                agentAuditChanges,
                "propiedad",
                null,
                equipo.propiedad ?? "Empresa"
            );

            addAgentAuditChange(
                agentAuditChanges,
                "propietarioExterno",
                null,
                equipo.propietarioExterno ?? null
            );

            addAgentAuditChange(
                agentAuditChanges,
                "empresaId",
                null,
                equipo.empresaId ?? empresaIdFinal
            );

            addAgentAuditChange(
                agentAuditChanges,
                "idSolicitante",
                null,
                equipo.idSolicitante ?? idSolicitanteFinal
            );

            addAgentAuditChange(
                agentAuditChanges,
                "solicitanteDetectadoEmail",
                null,
                equipo.solicitanteDetectadoEmail ??
                solicitanteDetectadoEmailFinal
            );

            addAgentAuditChange(
                agentAuditChanges,
                "usuarioSistemaEjecutor",
                null,
                usuarioSistemaEjecutor
            );

            addAgentAuditChange(
                agentAuditChanges,
                "tecnicoInstaladorEmail",
                null,
                tecnicoInstalador?.email ??
                tecnicoInstaladorEmail
            );

            addAgentAuditChange(
                agentAuditChanges,
                "lastSeenAt",
                null,
                equipo.lastSeenAt
            );
        } else {
            /*
             * Campos contextuales para identificar que el cambio
             * provino del agente.
             */
            addAgentAuditChange(
                agentAuditChanges,
                "origen",
                null,
                platform === "MACOS"
                    ? "MACOS_AGENT"
                    : "WINDOWS_AGENT"
            );

            addAgentAuditChange(
                agentAuditChanges,
                "accionAgente",
                null,
                "INVENTARIO_ACTUALIZADO"
            );

            /*
             * Solo se agregan los campos realmente modificados.
             */
            addAgentAuditChange(
                agentAuditChanges,
                "hostname",
                equipoAntesUpdate?.hostname,
                equipo.hostname
            );

            addAgentAuditChange(
                agentAuditChanges,
                "usuarioActual",
                equipoAntesUpdate?.usuarioActual,
                equipo.usuarioActual
            );

            addAgentAuditChange(
                agentAuditChanges,
                "procesador",
                equipoAntesUpdate?.procesador,
                equipo.procesador
            );

            addAgentAuditChange(
                agentAuditChanges,
                "ram",
                equipoAntesUpdate?.ram,
                equipo.ram
            );

            addAgentAuditChange(
                agentAuditChanges,
                "ramGb",
                equipoAntesUpdate?.ramGb,
                equipo.ramGb
            );

            addAgentAuditChange(
                agentAuditChanges,
                "disco",
                equipoAntesUpdate?.disco,
                equipo.disco
            );

            addAgentAuditChange(
                agentAuditChanges,
                "diskTotalGb",
                equipoAntesUpdate?.diskTotalGb,
                equipo.diskTotalGb
            );

            addAgentAuditChange(
                agentAuditChanges,
                "diskFreeGb",
                equipoAntesUpdate?.diskFreeGb,
                equipo.diskFreeGb
            );

            addAgentAuditChange(
                agentAuditChanges,
                "localIp",
                equipoAntesUpdate?.localIp,
                equipo.localIp
            );

            addAgentAuditChange(
                agentAuditChanges,
                "publicIp",
                equipoAntesUpdate?.publicIp,
                equipo.publicIp
            );

            addAgentAuditChange(
                agentAuditChanges,
                "macAddress",
                equipoAntesUpdate?.macAddress,
                equipo.macAddress
            );

            addAgentAuditChange(
                agentAuditChanges,
                "lastBootAt",
                equipoAntesUpdate?.lastBootAt,
                equipo.lastBootAt
            );

            /*
             * lastSeenAt cambia en cada sincronización.
             * Lo dejamos fuera del historial visual para evitar ruido.
             */

            addAgentAuditChange(
                agentAuditChanges,
                "estadoAgente",
                equipoAntesUpdate?.estadoAgente,
                equipo.estadoAgente
            );

            addAgentAuditChange(
                agentAuditChanges,
                "agenteVersion",
                equipoAntesUpdate?.agenteVersion,
                equipo.agenteVersion
            );

            addAgentAuditChange(
                agentAuditChanges,
                "empresaId",
                equipoAntesUpdate?.empresaId,
                equipo.empresaId
            );

            addAgentAuditChange(
                agentAuditChanges,
                "idSolicitante",
                equipoAntesUpdate?.idSolicitante,
                equipo.idSolicitante
            );

            addAgentAuditChange(
                agentAuditChanges,
                "solicitanteDetectadoEmail",
                equipoAntesUpdate?.solicitanteDetectadoEmail,
                equipo.solicitanteDetectadoEmail
            );

            addAgentAuditChange(
                agentAuditChanges,
                "requiereRevisionSolicitante",
                equipoAntesUpdate?.requiereRevisionSolicitante,
                equipo.requiereRevisionSolicitante
            );

            addAgentAuditChange(
                agentAuditChanges,
                "motivoRevisionSolicitante",
                equipoAntesUpdate?.motivoRevisionSolicitante,
                equipo.motivoRevisionSolicitante
            );
        }

        addAgentAuditChange(
            agentAuditChanges,
            "oneDriveEstado",
            detalleAntesUpdate?.oneDriveEstado,
            detalleDespuesUpdate.oneDriveEstado
        );

        addAgentAuditChange(
            agentAuditChanges,
            "oneDriveUsuario",
            detalleAntesUpdate?.oneDriveUsuario,
            detalleDespuesUpdate.oneDriveUsuario
        );

        addAgentAuditChange(
            agentAuditChanges,
            "oneDriveOperativo",
            detalleAntesUpdate?.oneDriveOperativo,
            detalleDespuesUpdate.oneDriveOperativo
        );

        addAgentAuditChange(
            agentAuditChanges,
            "oneDriveInstalado",
            detalleAntesUpdate?.oneDriveInstalado,
            detalleDespuesUpdate.oneDriveInstalado
        );

        addAgentAuditChange(
            agentAuditChanges,
            "oneDriveEnEjecucion",
            detalleAntesUpdate?.oneDriveEnEjecucion,
            detalleDespuesUpdate.oneDriveEnEjecucion
        );

        /*
  * =====================================================
  * BATERÍA
  * =====================================================
  *
  * Solo auditamos salud de batería si realmente
  * existe una batería física.
  *
  * SIN_BATERIA se conserva en DetalleEquipo y
  * EquipoAgenteEvento, pero no genera ruido en
  * Historial equipo.
  */

        if (
            hasBateriaPayload &&
            bateriaPresente
        ) {

            addAgentAuditChange(
                agentAuditChanges,
                "bateriaEstado",
                detalleAntesUpdate?.bateriaEstado,
                detalleDespuesUpdate.bateriaEstado
            );

            addAgentAuditChange(
                agentAuditChanges,
                "bateriaSaludPorcentaje",
                detalleAntesUpdate?.bateriaSaludPorcentaje,
                detalleDespuesUpdate.bateriaSaludPorcentaje
            );

            addAgentAuditChange(
                agentAuditChanges,
                "bateriaDesgastePorcentaje",
                detalleAntesUpdate?.bateriaDesgastePorcentaje,
                detalleDespuesUpdate.bateriaDesgastePorcentaje
            );

            addAgentAuditChange(
                agentAuditChanges,
                "bateriaCapacidadCompletaMWh",
                detalleAntesUpdate?.bateriaCapacidadCompletaMWh,
                detalleDespuesUpdate.bateriaCapacidadCompletaMWh
            );

            addAgentAuditChange(
                agentAuditChanges,
                "bateriaCiclos",
                detalleAntesUpdate?.bateriaCiclos,
                detalleDespuesUpdate.bateriaCiclos
            );
        }

        const camposCambioReal = Object.keys(agentAuditChanges).filter(
            (field) =>
                field !== "origen" &&
                field !== "accionAgente"
        );

        const debeCrearAudit =
            fueCreadoPorAgente ||
            camposCambioReal.length > 0;

        if (debeCrearAudit) {
            await prisma.auditLog.create({
                data: {
                    entity: "Equipo",
                    entityId: String(equipo.id_equipo),

                    action: fueCreadoPorAgente
                        ? ("CREATE" as any)
                        : ("UPDATE" as any),

                    actorId: null,

                    empresaId:
                        equipo.empresaId ??
                        empresaIdFinal ??
                        null,

                    description: fueCreadoPorAgente
                        ? platform === "MACOS"
                            ? "Equipo creado automáticamente desde agente macOS"
                            : "Equipo creado automáticamente desde agente Windows"
                        : platform === "MACOS"
                            ? "Inventario actualizado automáticamente desde agente macOS"
                            : "Inventario actualizado automáticamente desde agente Windows",

                    changes: agentAuditChanges,
                },
            });
        }

        /* Renombrado confirmado por el técnico en el agente (se informa después del reinicio) */
        const renombrado = body.hostnameRenombrado;
        const hostnameAnterior = cleanString(renombrado?.anterior);
        const hostnameNuevo = cleanString(renombrado?.nuevo);

        if (hostnameAnterior && hostnameNuevo) {
            const renombradoPor =
                cleanString(renombrado?.tecnicoEmail) ??
                cleanString(renombrado?.usuarioWindows) ??
                "técnico";

            await prisma.equipoAgenteEvento.create({
                data: {
                    equipoId: equipo.id_equipo,
                    tipo: "HOSTNAME_RENOMBRADO",
                    mensaje: `Hostname renombrado por ${renombradoPor}: ${hostnameAnterior} → ${hostnameNuevo}`,
                    metadata: {
                        Hostname: { before: hostnameAnterior, after: hostnameNuevo },
                        "Renombrado por": { before: null, after: renombradoPor },
                        fechaRenombrado: cleanString(renombrado?.fecha),
                    },
                },
            });
        }

        /* Token de una instalación nueva: se asocia al equipo en su primer inventario */
        if (autenticacion.tipo === "TOKEN" && !autenticacion.equipoId) {
            await vincularTokenAEquipo(autenticacion.tokenId, equipo.id_equipo);
        }

        await syncSoftwares(equipo.id_equipo, body.softwares);

        await syncAdicionalesDetectados(
            equipo.id_equipo,
            body.adicionalesDetectados
        );

        await prisma.equipoAgenteEvento.create({
            data: {
                equipoId: equipo.id_equipo,
                tipo: requiereRevisionSolicitante
                    ? "REVISION_SOLICITANTE"
                    : fueCreadoPorAgente
                        ? "INVENTORY_CREATED"
                        : "INVENTORY_SYNC",

                mensaje: requiereRevisionSolicitante
                    ? "El agente detectó información de solicitante que requiere revisión manual."
                    : fueCreadoPorAgente
                        ? platform === "MACOS"
                            ? "Equipo creado automáticamente desde agente macOS"
                            : "Equipo creado automáticamente desde agente Windows"
                        : platform === "MACOS"
                            ? "Inventario sincronizado automáticamente desde agente macOS"
                            : "Inventario sincronizado automáticamente desde agente Windows",
                metadata: {
                    hostname,
                    serial,

                    lastBootAt: body.lastBootAt ?? null,
                    uptimeText,
                    uptimeSeconds,

                    source,
                    platform,
                    ejecutadoPor: "SISTEMA",

                    accionAgente: fueCreadoPorAgente
                        ? "EQUIPO_CREADO"
                        : "INVENTARIO_ACTUALIZADO",

                    tecnicoInstaladorId: tecnicoInstalador?.id_tecnico ?? null,
                    tecnicoInstaladorNombre: tecnicoInstalador?.nombre ?? null,
                    tecnicoInstaladorEmail:
                        tecnicoInstalador?.email ?? tecnicoInstaladorEmail,

                    usuarioSistemaEjecutor,
                    usuarioWindowsEjecutor,
                    taskUserConfigurado,
                    usuarioMacEjecutor,
                    launchdLabel,
                    fileVaultEstado,

                    solicitanteEmail: solicitanteDetectadoEmailFinal,
                    solicitanteEmailFuente,

                    /* Identificación de hardware (agente >= 12) */
                    serialRecibido,
                    serialFuente: cleanString(body.serialFuente),
                    serialBios: cleanString(body.serialBios),
                    serialPlaca: cleanString(body.serialPlaca),
                    uuidEquipo: cleanString(body.uuidEquipo),
                    hardwareId,
                    esEquipoArmado,

                    conflictoCorreos,
                    correoSeleccionadoPorTecnico,
                    seleccionManualPersistida,
                    requiereRevisionSolicitanteAgente,
                    emailsDetectados,
                    dominioEmpresa,

                    empresaDetectadaId: empresaDetectada?.id_empresa ?? null,
                    empresaDetectadaNombre: empresaDetectada?.nombre ?? null,

                    solicitanteActualId,
                    solicitanteActualValido,
                    fuenteConfiableParaAsignar,

                    solicitanteDetectadoId: solicitanteDetectadoIdFinal,
                    solicitanteDetectadoEmail: solicitanteDetectadoEmailFinal,
                    solicitanteDetectadoNombre: solicitanteDetectado?.nombre ?? null,

                    empresaIdFinal,
                    solicitanteIdFinal: idSolicitanteFinal,

                    macAddress,
                    macWifi,
                    macEthernet,
                    localIp,

                    oneDrive,
                    oneDriveEstado,
                    oneDriveInstalado,
                    oneDriveEnEjecucion,
                    oneDriveOperativo,
                    oneDriveVersion,
                    oneDriveUsuario,
                    oneDriveDetalle: oneDriveDetalle ?? null,

                    bateria: {
                        presente:
                            bateriaPresente,

                        cantidad:
                            bateriaCantidad,

                        cargaPorcentaje:
                            bateriaCargaPorcentaje,

                        capacidadDisenoMWh:
                            bateriaCapacidadDisenoMWh,

                        capacidadCompletaMWh:
                            bateriaCapacidadCompletaMWh,

                        saludPorcentaje:
                            bateriaSaludPorcentaje,

                        desgastePorcentaje:
                            bateriaDesgastePorcentaje,

                        ciclos:
                            bateriaCiclos,

                        estado:
                            bateriaEstado,

                        nombre:
                            bateriaNombre,

                        fabricante:
                            bateriaFabricante,

                        serial:
                            bateriaSerial,

                        quimica:
                            bateriaQuimica,

                        advertencia:
                            bateriaAdvertencia,
                    },

                    adicionalesDetectados: Array.isArray(body.adicionalesDetectados)
                        ? body.adicionalesDetectados.filter(
                            (item) =>
                                cleanString(item.tipo)?.toUpperCase() === "MONITOR"
                        )
                        : [],

                    monitoresDetectados: Array.isArray(body.adicionalesDetectados)
                        ? body.adicionalesDetectados.filter(
                            (item) =>
                                cleanString(item.tipo)?.toUpperCase() === "MONITOR"
                        ).length
                        : 0,

                    requiereRevisionSolicitante,
                    motivoRevisionSolicitante,

                    clasificado: Boolean(empresaIdFinal && idSolicitanteFinal),
                    requiereClasificacion:
                        !empresaIdFinal ||
                        !idSolicitanteFinal ||
                        requiereRevisionSolicitante,

                    agenteVersion,
                },
            },
        });

        res.json({
            ok: true,
            message: "Inventario actualizado correctamente",
            platform,
            usuarioSistemaEjecutor,
            usuarioMacEjecutor,
            launchdLabel,
            fileVaultEstado,
            equipoId: equipo.id_equipo,
            empresaId: empresaIdFinal,
            solicitanteId: idSolicitanteFinal,

            solicitanteActualId,
            solicitanteDetectadoId: solicitanteDetectadoIdFinal,
            solicitanteDetectadoEmail: solicitanteDetectadoEmailFinal,
            solicitanteEmailFuente,
            conflictoCorreos,
            correoSeleccionadoPorTecnico,
            seleccionManualPersistida,
            emailsDetectados,

            macAddress,
            macWifi,
            macEthernet,
            localIp,

            oneDrive,
            oneDriveEstado,
            oneDriveInstalado,
            oneDriveEnEjecucion,
            oneDriveOperativo,
            oneDriveVersion,
            oneDriveUsuario,

            bateriaPresente,
            bateriaCantidad,
            bateriaCargaPorcentaje,

            bateriaCapacidadDisenoMWh,
            bateriaCapacidadCompletaMWh,

            bateriaSaludPorcentaje,
            bateriaDesgastePorcentaje,

            bateriaCiclos,
            bateriaEstado,

            bateriaNombre,
            bateriaFabricante,
            bateriaSerial,
            bateriaQuimica,
            bateriaAdvertencia,

            adicionalesDetectados: Array.isArray(body.adicionalesDetectados)
                ? body.adicionalesDetectados.filter(
                    (item) =>
                        cleanString(item.tipo)?.toUpperCase() === "MONITOR"
                ).length
                : 0,

            monitoresDetectados: Array.isArray(body.adicionalesDetectados)
                ? body.adicionalesDetectados.filter(
                    (item) =>
                        cleanString(item.tipo)?.toUpperCase() === "MONITOR"
                ).length
                : 0,

            lastBootAt: body.lastBootAt ?? null,
            uptimeText,
            uptimeSeconds,

            requiereRevisionSolicitante,
            motivoRevisionSolicitante,

            clasificado: Boolean(empresaIdFinal && idSolicitanteFinal),
            requiereClasificacion:
                !empresaIdFinal || !idSolicitanteFinal || requiereRevisionSolicitante,

            hostnameSugerido: await hostnameSugeridoParaAgente(equipo.id_equipo),

            /* El agente lo guarda en state\servidor.json: cambiarlo no requiere tocar los PCs */
            intervaloEnvioDias: intervaloEnvioDias(),
        });
    } catch (error) {
        console.error("❌ Error recibiendo inventario del agente:", error);

        res.status(500).json({
            ok: false,
            error: "Error interno recibiendo inventario del agente",
        });
    }
}

/* =========================
   GET /api/equipos/agent
========================= */

export async function listEquiposAgent(req: Request, res: Response) {
    try {
        const search = String(req.query.search ?? "").trim();
        const empresaIdQuery = Number(req.query.empresaId || 0);
        const estadoAgente = String(req.query.estadoAgente ?? "").trim();
        const soloConAgente = String(req.query.soloConAgente ?? "false") === "true";
        const pendienteClasificacion =
            String(req.query.pendienteClasificacion ?? "false") === "true";

        const user = (req as any).user;

        const isCliente = user?.rol === "CLIENTE";
        const empresaIdFromUser = user?.empresaId ? Number(user.empresaId) : null;

        const empresaId =
            isCliente && empresaIdFromUser
                ? empresaIdFromUser
                : empresaIdQuery || undefined;

        const andFilters: any[] = [{ deletedAt: null }];

        if (empresaId) {
            andFilters.push({
                OR: [
                    { empresaId },
                    {
                        solicitante: {
                            is: {
                                empresaId,
                            },
                        },
                    },
                ],
            });
        }

        if (soloConAgente) {
            andFilters.push({
                lastSeenAt: {
                    not: null,
                },
            });
        }

        if (pendienteClasificacion) {
            andFilters.push({
                lastSeenAt: {
                    not: null,
                },
            });

            andFilters.push({
                OR: [
                    { empresaId: null },
                    { idSolicitante: null },
                    { requiereRevisionSolicitante: true },
                ],
            });
        }

        if (estadoAgente) {
            andFilters.push({
                estadoAgente: estadoAgente as any,
            });
        }

        if (search) {
            andFilters.push({
                OR: [
                    { hostname: { contains: search, mode: "insensitive" } },
                    { serial: { contains: search, mode: "insensitive" } },
                    { marca: { contains: search, mode: "insensitive" } },
                    { modelo: { contains: search, mode: "insensitive" } },
                    { usuarioActual: { contains: search, mode: "insensitive" } },
                    { localIp: { contains: search, mode: "insensitive" } },
                    { macAddress: { contains: search, mode: "insensitive" } },
                    {
                        solicitanteDetectadoEmail: {
                            contains: search,
                            mode: "insensitive",
                        },
                    },
                    {
                        detalle: {
                            is: {
                                teamViewer: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    },
                    {
                        solicitante: {
                            is: {
                                nombre: { contains: search, mode: "insensitive" },
                            },
                        },
                    },
                    {
                        solicitante: {
                            is: {
                                email: { contains: search, mode: "insensitive" },
                            },
                        },
                    },
                    {
                        empresa: {
                            is: {
                                nombre: { contains: search, mode: "insensitive" },
                            },
                        },
                    },
                ],
            });
        }

        const equipos = await prisma.equipo.findMany({
            where: {
                AND: andFilters,
            },
            include: {
                empresa: {
                    select: {
                        id_empresa: true,
                        nombre: true,
                        razonSocial: true,
                    },
                },
                solicitante: {
                    select: {
                        id_solicitante: true,
                        nombre: true,
                        email: true,
                        deactivatedAt: true,
                    },
                },
                detalle: true,
                _count: {
                    select: {
                        softwares: true,
                        agenteEventos: true,
                    },
                },
            },
            orderBy: [
                {
                    lastSeenAt: "desc",
                },
                {
                    updatedAt: "desc",
                },
            ],
            take: 300,
        });

        res.json({
            ok: true,
            equipos,
        });
    } catch (error) {
        console.error("❌ Error listando equipos con agente:", error);

        res.status(500).json({
            ok: false,
            error: "Error interno listando equipos con agente",
        });
    }
}

/* =========================
   GET /api/equipos/agent/:id
========================= */

export async function getEquipoAgentById(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);

        if (!Number.isFinite(id)) {
            res.status(400).json({
                ok: false,
                error: "ID inválido",
            });
            return;
        }

        const user = (req as any).user;
        const isCliente = user?.rol === "CLIENTE";
        const empresaIdFromUser = user?.empresaId ? Number(user.empresaId) : null;

        const equipo = await prisma.equipo.findFirst({
            where: {
                id_equipo: id,
                deletedAt: null,

                ...(isCliente && empresaIdFromUser
                    ? {
                        OR: [
                            { empresaId: empresaIdFromUser },
                            {
                                solicitante: {
                                    is: {
                                        empresaId: empresaIdFromUser,
                                    },
                                },
                            },
                        ],
                    }
                    : {}),
            },
            include: {
                empresa: {
                    select: {
                        id_empresa: true,
                        nombre: true,
                        razonSocial: true,
                    },
                },
                solicitante: {
                    select: {
                        id_solicitante: true,
                        nombre: true,
                        email: true,
                        telefono: true,
                        deactivatedAt: true,
                    },
                },
                detalle: true,
                softwares: {
                    orderBy: {
                        nombre: "asc",
                    },
                },
                agenteEventos: {
                    orderBy: {
                        createdAt: "desc",
                    },
                    take: 50,
                },
                adicionalesRelacion: {
                    include: {
                        adicional: true,
                    },

                    orderBy: {
                        id: "asc",
                    },
                },
            },
        });

        if (!equipo) {
            res.status(404).json({
                ok: false,
                error: "Equipo no encontrado",
            });
            return;
        }

        const adicionales =
            equipo.adicionalesRelacion.map(
                (
                    relacion
                ) => ({
                    ...relacion.adicional,

                    relacionId:
                        relacion.id,

                    equipoId:
                        relacion.equipoId,

                    origenRelacion:
                        relacion.origen,

                    observacionRelacion:
                        relacion.observacion,
                })
            );

        res.json({
            ok: true,

            equipo: {
                ...equipo,

                /*
                 * Estado que ve el usuario: mismo criterio que el dashboard
                 * (Desinstalado / Sin conexión / Sin agente / Activo).
                 * El valor guardado sigue disponible en estadoAgenteGuardado.
                 */
                estadoAgente: estadoAgenteEfectivo(
                    equipo.estadoAgente,
                    equipo.lastSeenAt
                ),
                estadoAgenteGuardado: equipo.estadoAgente,

                /*
                 * Compatibilidad temporal con
                 * componentes que todavía esperan
                 * equipo.adicionales.
                 */
                adicionales,

                adicionalesRelacion:
                    equipo.adicionalesRelacion,
            },
        });
    } catch (error) {
        console.error("❌ Error obteniendo equipo con agente:", error);

        res.status(500).json({
            ok: false,
            error: "Error interno obteniendo equipo",
        });
    }
}