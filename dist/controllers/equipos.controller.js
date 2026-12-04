import { prisma } from "../lib/prisma.js";
import { z } from "zod";
// Importar solo lo que Prisma sí está exportando correctamente
import { Prisma, TipoEquipo, EstadoEquipo } from "@prisma/client";
import { calcularAnioPcDesdeSerial, normalizarAnioPc, } from "../utils/equipos/anio-pc.util.js";
import { estadoAgenteEfectivo, horasSinConexionAgente } from "../service/equipos/estado-agente.service.js";
// Define AuditAction manualmente aquí para que no rompa el código de abajo
var AuditAction;
(function (AuditAction) {
    AuditAction["CREATE"] = "CREATE";
    AuditAction["UPDATE"] = "UPDATE";
    AuditAction["DELETE"] = "DELETE";
})(AuditAction || (AuditAction = {}));
const PROPIEDADES_EQUIPO = ["Empresa", "Personal", "Externo"];
/* ================== Schemas ================== */
/* Campos del selector «Buscar en:» (antes del esquema, que los usa) */
const CAMPOS_BUSQUEDA_EQUIPO = [
    "GENERAL",
    "ID",
    "SERIAL",
    "HOSTNAME",
    "SOLICITANTE",
    "EMPRESA",
    "MARCA_MODELO",
    "IP",
    "MAC",
    "RUT",
];
const listQuerySchema = z.object({
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().positive().max(1000).default(20),
    search: z.string().trim().optional(),
    // Selector «Buscar en:» (GENERAL = búsqueda en todos los campos, como siempre)
    searchField: z
        .enum(CAMPOS_BUSQUEDA_EQUIPO)
        .default("GENERAL")
        .optional(),
    marca: z.string().trim().optional(),
    tipo: z.nativeEnum(TipoEquipo).optional(),
    propiedad: z.enum(PROPIEDADES_EQUIPO).optional(),
    propietarioExterno: z.string().trim().optional(),
    anioPc: z.coerce.number().int().optional(),
    anioPcDesde: z.coerce.number().int().optional(),
    anioPcHasta: z.coerce.number().int().optional(),
    anioPcOrigen: z.enum(["AUTO", "MANUAL", "NO_DETERMINADO"]).optional(),
    createdFrom: z.coerce.date().optional(),
    createdTo: z.coerce.date().optional(),
    updatedFrom: z.coerce.date().optional(),
    updatedTo: z.coerce.date().optional(),
    // Filtros por fecha de mantención.
    // Estos vienen desde el front como string en formato YYYY-MM-DD.
    mantencionDesde: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    mantencionHasta: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    // Filtros Mant.General RIDS
    mantGeneral: z.enum(["TODOS", "INSTALADO", "NO_INSTALADO"]).default("TODOS").optional(),
    mantGeneralDesde: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    mantGeneralHasta: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    // Filtros Agente / Script RIDS
    agente: z
        .enum(["TODOS", "INSTALADO", "NO_INSTALADO", "ACTIVO", "SIN_CONEXION", "DESINSTALADO"])
        .default("TODOS")
        .optional(),
    agenteDesde: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    agenteHasta: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    auditTecnicoId: z.coerce.number().int().positive().optional(),
    auditFrom: z.coerce.date().optional(),
    auditTo: z.coerce.date().optional(),
    auditAction: z.enum(["CREATE", "UPDATE", "ALL"]).default("ALL").optional(),
    empresaId: z.coerce.number().int().optional(),
    empresaName: z.string().trim().optional(),
    solicitanteId: z.coerce.number().int().optional(),
    solicitanteMultiplesEquipos: z
        .enum(["TODOS", "MULTIPLES"])
        .default("TODOS")
        .optional(),
    mode: z.enum(["full", "selector"]).default("full").optional(),
    estado: z.nativeEnum(EstadoEquipo).optional(),
    sortBy: z
        .enum([
        "id_equipo",
        "serial",
        "tipo",
        "estado",
        "marca",
        "modelo",
        "anioPc",
        "anioPcOrigen",
        "procesador",
        "ram",
        "disco",
        "propiedad",
        "propietarioExterno",
        "createdAt",
        "updatedAt",
        // AGENTE
        "hostname",
        "usuarioActual",
        "lastSeenAt",
        "estadoAgente",
        // MANT.GENERAL RIDS
        "mantGeneralInstalado",
        "mantGeneralVersion",
        "mantGeneralLastSeenAt",
        "mantGeneralInstalledAt",
    ])
        .default("id_equipo")
        .optional(),
    sortDir: z.enum(["asc", "desc"]).default("desc").optional(),
});
const createEquipoSchema = z.object({
    empresaId: z.coerce.number().int().positive().optional(),
    idSolicitante: z.coerce.number().int().positive().nullable().optional(),
    tipo: z.nativeEnum(TipoEquipo).default(TipoEquipo.GENERICO),
    serial: z.string().trim().min(1),
    marca: z.string().trim().min(1),
    modelo: z.string().trim().min(1),
    anioPc: z.coerce.number().int().nullable().optional(),
    anioPcOrigen: z.enum(["AUTO", "MANUAL", "NO_DETERMINADO"]).optional(),
    procesador: z.string().trim().min(1),
    ram: z.string().trim().min(1),
    disco: z.string().trim().min(1),
    propiedad: z.enum(PROPIEDADES_EQUIPO).default("Empresa"),
    propietarioExterno: z.string().trim().max(200).optional().nullable(),
    estado: z.nativeEnum(EstadoEquipo).default(EstadoEquipo.ACTIVO),
    observaciones: z.string().trim().optional().nullable(),
    macWifi: z.string().optional(),
    redEthernet: z.string().optional(),
    so: z.string().optional(),
    tipoDd: z.string().optional(),
    estadoAlm: z.string().optional(),
    office: z.string().optional(),
    teamViewer: z.string().optional(),
    claveTv: z.string().optional(),
    revisado: z.string().optional(),
    adminRidsUsuario: z.string().optional(),
    adminRidsPassword: z.string().optional(),
    usuarioEmpresa: z.string().optional(),
    passwordEmpresa: z.string().optional(),
    usuarioPersonal: z.string().optional(),
    passwordPersonal: z.string().optional(),
});
// Nuevo: acepta 1 equipo o { equipos: [...] }
const createEquiposRequestSchema = z.union([
    createEquipoSchema, // 1 solo equipo
    z.array(createEquipoSchema).min(1), // array directo
    z.object({
        equipos: z.array(createEquipoSchema).min(1), // { equipos: [...] }
    }),
]);
// Esquema para actualizar equipo (todos los campos opcionales)
const equipoUpdateSchema = z.object({
    idSolicitante: z.coerce.number().int().positive().nullable().optional(),
    tipo: z.nativeEnum(TipoEquipo).optional(),
    serial: z.string().trim().min(1).optional(),
    marca: z.string().trim().min(1).optional(),
    modelo: z.string().trim().min(1).optional(),
    anioPc: z.coerce.number().int().nullable().optional(),
    anioPcOrigen: z.enum(["AUTO", "MANUAL", "NO_DETERMINADO"]).optional(),
    procesador: z.string().trim().min(1).optional(),
    ram: z.string().trim().min(1).optional(),
    disco: z.string().trim().min(1).optional(),
    propiedad: z.enum(PROPIEDADES_EQUIPO).optional(),
    propietarioExterno: z.string().trim().max(200).optional().nullable(),
    estado: z.nativeEnum(EstadoEquipo).optional(),
    observaciones: z.string().trim().optional().nullable(),
    // NUEVOS
    macWifi: z.string().optional(),
    redEthernet: z.string().optional(),
    so: z.string().optional(),
    tipoDd: z.string().optional(),
    estadoAlm: z.string().optional(),
    office: z.string().optional(),
    teamViewer: z.string().optional(),
    claveTv: z.string().optional(),
    revisado: z.string().optional(),
    adminRidsUsuario: z.string().optional(),
    adminRidsPassword: z.string().optional(),
    usuarioEmpresa: z.string().optional(),
    passwordEmpresa: z.string().optional(),
    usuarioPersonal: z.string().optional(),
    passwordPersonal: z.string().optional(),
    empresaId: z.coerce.number().int().positive().optional(),
});
/* ================== CACHE SIMPLE ================== */
const equiposCache = new Map();
function clearCache() {
    equiposCache.clear();
}
function normalizarPropiedadEquipo(value) {
    const propiedad = String(value ?? "Empresa").trim();
    if (PROPIEDADES_EQUIPO.includes(propiedad)) {
        return propiedad;
    }
    return "Empresa";
}
function normalizarPropietarioExterno(propiedad, value) {
    const propietarioExterno = String(value ?? "").trim();
    if (propiedad !== "Externo") {
        return null;
    }
    return propietarioExterno || null;
}
/* ================== Helpers ================== */
function mapOrderBy(sortBy, sortDir) {
    const allowed = [
        "id_equipo",
        "serial",
        "tipo",
        "marca",
        "modelo",
        "anioPc",
        "anioPcOrigen",
        "procesador",
        "ram",
        "disco",
        "propiedad",
        "propietarioExterno",
        "createdAt",
        "updatedAt",
        // AGENTE
        "hostname",
        "usuarioActual",
        "lastSeenAt",
        "estadoAgente",
        "estado",
        // MANT.GENERAL RIDS
        "mantGeneralInstalado",
        "mantGeneralVersion",
        "mantGeneralLastSeenAt",
        "mantGeneralInstalledAt",
    ];
    const key = allowed.includes(sortBy)
        ? sortBy
        : "id_equipo";
    return { [key]: sortDir };
}
function normalizeDateOnly(value) {
    if (!value)
        return null;
    const text = String(value).trim();
    if (!text)
        return null;
    const isoDateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (isoDateOnlyMatch)
        return text;
    const isoDateTimeMatch = /^(\d{4})-(\d{2})-(\d{2})T/.exec(text);
    if (isoDateTimeMatch) {
        const [, year, month, day] = isoDateTimeMatch;
        return `${year}-${month}-${day}`;
    }
    const clDashMatch = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text);
    if (clDashMatch) {
        const [, day, month, year] = clDashMatch;
        return `${year}-${month}-${day}`;
    }
    const clSlashMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
    if (clSlashMatch) {
        const [, day, month, year] = clSlashMatch;
        return `${year}-${month}-${day}`;
    }
    return null;
}
/* =========================
   Búsqueda por campo (selector «Buscar en:»)
========================= */
/* Variantes de una MAC escrita sin separadores: F0D5BF -> F0-D5-BF y F0:D5:BF */
function variantesMac(texto) {
    const limpia = normalizeMacSearch(texto);
    const variantes = new Set([texto.trim()]);
    if (limpia.length >= 2) {
        const pares = limpia.match(/.{1,2}/g) ?? [];
        variantes.add(limpia);
        variantes.add(pares.join("-"));
        variantes.add(pares.join(":"));
    }
    return Array.from(variantes).filter(Boolean);
}
function buildBusquedaPorCampo(campo, texto, INS, solicitanteIdsByRut) {
    const contiene = { contains: texto, mode: INS };
    switch (campo) {
        case "ID": {
            const id = Number(texto.replace(/^#/, "").trim());
            return Number.isInteger(id) && id > 0
                ? { id_equipo: id }
                : { id_equipo: -1 };
        }
        case "SERIAL":
            return { serial: contiene };
        case "HOSTNAME":
            return { hostname: contiene };
        case "SOLICITANTE":
            return {
                solicitante: {
                    is: {
                        OR: [{ nombre: contiene }, { email: contiene }],
                    },
                },
            };
        case "EMPRESA": {
            const empresaCoincide = {
                OR: [{ nombre: contiene }, { razonSocial: contiene }],
            };
            return {
                OR: [
                    { empresa: { is: empresaCoincide } },
                    { solicitante: { is: { empresa: { is: empresaCoincide } } } },
                ],
            };
        }
        case "MARCA_MODELO": {
            /* Cada palabra debe estar en la marca o en el modelo: «HP EliteBook» */
            const palabras = texto.split(/\s+/).filter(Boolean);
            return {
                AND: palabras.map((palabra) => ({
                    OR: [
                        { marca: { contains: palabra, mode: INS } },
                        { modelo: { contains: palabra, mode: INS } },
                    ],
                })),
            };
        }
        case "IP":
            return {
                OR: [{ localIp: contiene }, { publicIp: contiene }],
            };
        case "MAC": {
            const condiciones = [];
            for (const variante of variantesMac(texto)) {
                const c = { contains: variante, mode: INS };
                condiciones.push({ macAddress: c }, { detalle: { is: { macWifi: c } } }, { detalle: { is: { redEthernet: c } } });
            }
            return { OR: condiciones };
        }
        case "RUT": {
            const rutLimpio = normalizeRutSearch(texto);
            const condiciones = [
                { solicitante: { is: { rut: contiene } } },
            ];
            if (rutLimpio) {
                condiciones.push({
                    solicitante: { is: { rut: { contains: rutLimpio, mode: INS } } },
                });
            }
            if (solicitanteIdsByRut.length > 0) {
                condiciones.push({ idSolicitante: { in: solicitanteIdsByRut } });
            }
            return { OR: condiciones };
        }
    }
}
function normalizeRutSearch(value) {
    return String(value ?? "")
        .replace(/[^0-9kK]/g, "")
        .toUpperCase();
}
function rutWithDash(value) {
    const clean = normalizeRutSearch(value);
    if (!clean)
        return null;
    if (clean.length <= 1)
        return clean;
    const cuerpo = clean.slice(0, -1);
    const dv = clean.slice(-1);
    return `${cuerpo}-${dv}`;
}
function normalizeMacSearch(value) {
    return String(value ?? "")
        .replace(/[^a-fA-F0-9]/g, "")
        .toUpperCase();
}
function normalizarBusquedaTipoEquipo(value) {
    return value
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ");
}
// funcion que devuelve los tipos de equipo que coinciden con esa búsqueda (basado en palabras clave).
function obtenerTiposEquipoDesdeBusqueda(search) {
    const q = normalizarBusquedaTipoEquipo(search);
    if (!q)
        return [];
    const opciones = [
        {
            tipo: TipoEquipo.GENERICO,
            palabras: ["generico", "general"],
        },
        {
            tipo: TipoEquipo.NOTEBOOK,
            palabras: ["notebook", "laptop", "portatil", "portátil"],
        },
        {
            tipo: TipoEquipo.ALL_IN_ONE,
            palabras: ["all in one", "aio", "todo en uno"],
        },
        {
            tipo: TipoEquipo.DESKTOP,
            palabras: ["desktop", "pc escritorio", "escritorio"],
        },
        {
            tipo: TipoEquipo.CPU,
            palabras: ["cpu", "torre", "gabinete"],
        },
        {
            tipo: TipoEquipo.EQUIPO_ARMADO,
            palabras: ["equipo armado", "pc armado", "armado"],
        },
        {
            tipo: TipoEquipo.IMPRESORA,
            palabras: ["impresora", "printer"],
        },
        {
            tipo: TipoEquipo.SCANNER,
            palabras: ["scanner", "escaner", "escáner"],
        },
        {
            tipo: TipoEquipo.LASER,
            palabras: ["laser", "láser"],
        },
        {
            tipo: TipoEquipo.LED,
            palabras: ["led"],
        },
        {
            tipo: TipoEquipo.MONITOR,
            palabras: ["monitor", "pantalla", "display"],
        },
        {
            tipo: TipoEquipo.NAS,
            palabras: ["nas", "servidor nas", "almacenamiento nas"],
        },
        {
            tipo: TipoEquipo.ROUTER,
            palabras: ["router", "enrutador"],
        },
        {
            tipo: TipoEquipo.DISCO_DURO_EXTERNO,
            palabras: [
                "disco duro externo",
                "disco externo",
                "hdd externo",
                "ssd externo",
                "almacenamiento externo",
            ],
        },
        {
            tipo: TipoEquipo.CARGADOR,
            palabras: ["cargador", "charger", "adaptador corriente"],
        },
        {
            tipo: TipoEquipo.INSUMOS_COMPUTACIONALES,
            palabras: [
                "insumo",
                "insumos",
                "insumos computacionales",
                "accesorios computacionales",
            ],
        },
        {
            tipo: TipoEquipo.RELOJ_CONTROL,
            palabras: [
                "reloj control",
                "reloj de control",
                "control asistencia",
                "reloj asistencia",
            ],
        },
        {
            tipo: TipoEquipo.OTRO,
            palabras: ["otro", "otros"],
        },
    ];
    return opciones
        .filter((item) => item.palabras.some((palabra) => {
        const palabraNormalizada = normalizarBusquedaTipoEquipo(palabra);
        return q.includes(palabraNormalizada) || palabraNormalizada.includes(q);
    }))
        .map((item) => item.tipo);
}
// función que valida si el rol es válido, o devuelve undefined para que Zod lo rechace (en vez de lanzar un error por tipo)
function buildDetalleEquipoSearchOR(searchText, INS) {
    return [
        {
            detalle: {
                is: {
                    macWifi: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    redEthernet: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    so: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    tipoDd: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    estadoAlm: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    office: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    teamViewer: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    claveTv: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    revisado: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    adminRidsUsuario: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    usuarioEmpresa: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
        {
            detalle: {
                is: {
                    usuarioPersonal: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            },
        },
    ];
}
/* =========================================================
   ADICIONALES — COMPATIBILIDAD NUEVO MODELO N:N
========================================================= */
function flattenAdicionalesRelacion(relaciones) {
    if (!Array.isArray(relaciones)) {
        return [];
    }
    return relaciones
        .map((relacion) => {
        const adicional = relacion?.adicional;
        if (!adicional) {
            return null;
        }
        return {
            ...adicional,
            /*
             * Información de la relación.
             */
            relacionId: relacion.id,
            equipoId: relacion.equipoId,
            origenRelacion: relacion.origen,
            observacionRelacion: relacion.observacion ?? null,
        };
    })
        .filter(Boolean);
}
// Convierte valores a bigint de forma segura (para el seed de fdSourceMap)
function flattenRow(e) {
    const detalle = e.detalle ?? null;
    const empresaDirecta = e.empresa ?? null;
    const empresaSolicitante = e.solicitante?.empresa ?? null;
    const empresaFinal = empresaDirecta ?? empresaSolicitante ?? null;
    return {
        id_equipo: e.id_equipo,
        serial: e.serial,
        tipo: e.tipo,
        marca: e.marca,
        modelo: e.modelo,
        anioPc: e.anioPc ?? null,
        anioPcOrigen: e.anioPcOrigen ?? null,
        procesador: e.procesador,
        ram: e.ram,
        disco: e.disco,
        propiedad: e.propiedad,
        propietarioExterno: e.propietarioExterno ?? null,
        observaciones: e.observaciones ?? null,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
        // Relación manual / CRM
        solicitante: e.solicitante?.nombre ?? "[Sin solicitante]",
        solicitanteRut: e.solicitante?.rut ?? null,
        solicitanteEmail: e.solicitante?.email ?? null,
        idSolicitante: e.idSolicitante ?? null,
        solicitanteEmpresaId: e.solicitante?.empresaId ??
            e.solicitante?.empresa?.id_empresa ??
            null,
        solicitanteEmpresa: e.solicitante?.empresa?.nombre ??
            null,
        empresa: empresaFinal?.nombre ?? null,
        empresaId: e.empresaId ??
            empresaFinal?.id_empresa ??
            null,
        // ===============================
        // AGENTE WINDOWS
        // ===============================
        hostname: e.hostname ?? null,
        usuarioActual: e.usuarioActual ?? null,
        dominio: e.dominio ?? null,
        localIp: e.localIp ?? null,
        publicIp: e.publicIp ?? null,
        macAddress: e.macAddress ?? null,
        ramGb: e.ramGb ?? null,
        diskTotalGb: e.diskTotalGb ?? null,
        diskFreeGb: e.diskFreeGb ?? null,
        lastBootAt: e.lastBootAt ?? null,
        lastSeenAt: e.lastSeenAt ?? null,
        agenteVersion: e.agenteVersion ?? null,
        agenteActivo: e.agenteActivo ?? false,
        // Mismo criterio que el dashboard de agentes (umbral AGENT_OFFLINE_AFTER_HOURS)
        estadoAgente: estadoAgenteEfectivo(e.estadoAgente, e.lastSeenAt),
        // ===============================
        // MANT.GENERAL RIDS
        // ===============================
        mantGeneralInstalado: e.mantGeneralInstalado ?? false,
        mantGeneralVersion: e.mantGeneralVersion ?? null,
        mantGeneralLastSeenAt: e.mantGeneralLastSeenAt ?? null,
        mantGeneralInstalledAt: e.mantGeneralInstalledAt ?? null,
        mantGeneralConfigPath: e.mantGeneralConfigPath ?? null,
        mantGeneralExePath: e.mantGeneralExePath ?? null,
        mantGeneralTecnicoId: e.mantGeneralTecnicoId ?? null,
        // Detalle técnico manual + datos de agente
        macWifi: detalle?.macWifi ?? null,
        redEthernet: detalle?.redEthernet ?? null,
        so: detalle?.so ?? null,
        tipoDd: detalle?.tipoDd ?? null,
        estadoAlm: detalle?.estadoAlm ?? null,
        office: detalle?.office ?? null,
        teamViewer: detalle?.teamViewer ?? null,
        claveTv: detalle?.claveTv ?? null,
        revisado: detalle?.revisado ?? null,
        adminRidsUsuario: detalle?.adminRidsUsuario ?? null,
        adminRidsPassword: detalle?.adminRidsPassword ?? null,
        usuarioEmpresa: detalle?.usuarioEmpresa ?? null,
        passwordEmpresa: detalle?.passwordEmpresa ?? null,
        usuarioPersonal: detalle?.usuarioPersonal ?? null,
        passwordPersonal: detalle?.passwordPersonal ?? null,
        antivirusNombre: detalle?.antivirusNombre ?? null,
        antivirusActivo: detalle?.antivirusActivo ?? null,
        firewallActivo: detalle?.firewallActivo ?? null,
        bitlockerEstado: detalle?.bitlockerEstado ?? null,
        windowsUpdate: detalle?.windowsUpdate ?? null,
        observacionAgente: detalle?.observacionAgente ?? null,
        adicionales: flattenAdicionalesRelacion(e.adicionalesRelacion),
        adicionalesRelacion: e.adicionalesRelacion ?? [],
        _count: e._count ?? undefined,
        estado: e.estado,
    };
}
// Asegura que exista un solicitante placeholder para la empresa dada, y devuelve su ID
async function ensurePlaceholderSolicitante(empresaId) {
    const PLACEHOLDER_NAME = "[SIN SOLICITANTE]";
    const found = await prisma.solicitante.findFirst({
        where: { empresaId, nombre: PLACEHOLDER_NAME },
        select: { id_solicitante: true },
    });
    if (found)
        return found.id_solicitante;
    const created = await prisma.solicitante.create({
        data: { empresaId, nombre: PLACEHOLDER_NAME },
        select: { id_solicitante: true },
    });
    return created.id_solicitante;
}
function buildEquipoEmpresaActivaWhere() {
    return {
        OR: [
            /*
             * Si Equipo.empresaId está asignado,
             * esa es la empresa principal.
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
             * Si no tiene empresa directa,
             * se utiliza la del solicitante.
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
             * Equipos sin empresa ni solicitante
             * permanecen visibles.
             */
            {
                empresaId: null,
                idSolicitante: null,
            },
        ],
    };
}
/* ================== LIST ================== */
export async function listEquipos(req, res) {
    try {
        const q = listQuerySchema.parse(req.query);
        const INS = "insensitive";
        const user = req.user;
        let auditEquipoIds = null;
        const tieneFiltroAuditoria = Boolean(q.auditTecnicoId) ||
            Boolean(q.auditFrom) ||
            Boolean(q.auditTo) ||
            (Boolean(q.auditAction) && q.auditAction !== "ALL");
        if (tieneFiltroAuditoria) {
            /*
             * =====================================================
             * 1. ACTIVIDAD MANUAL — AuditLog
             * =====================================================
             */
            const auditWhere = {
                entity: {
                    in: [
                        "Equipo",
                        "DetalleEquipo",
                    ],
                },
                ...(q.auditTecnicoId
                    ? {
                        actorId: q.auditTecnicoId,
                    }
                    : {}),
                ...(q.auditAction &&
                    q.auditAction !== "ALL"
                    ? {
                        action: q.auditAction,
                    }
                    : {
                        action: {
                            in: [
                                AuditAction.CREATE,
                                AuditAction.UPDATE,
                            ],
                        },
                    }),
                ...(q.auditFrom || q.auditTo
                    ? {
                        createdAt: {
                            ...(q.auditFrom
                                ? {
                                    gte: q.auditFrom,
                                }
                                : {}),
                            ...(q.auditTo
                                ? {
                                    lte: q.auditTo,
                                }
                                : {}),
                        },
                    }
                    : {}),
            };
            const logs = await prisma.auditLog.findMany({
                where: auditWhere,
                select: {
                    entity: true,
                    entityId: true,
                },
            });
            /*
             * IDs registrados directamente como entity = Equipo.
             */
            const equipoIdsDirectos = logs
                .filter((log) => log.entity ===
                "Equipo")
                .map((log) => Number(log.entityId))
                .filter((id) => Number.isInteger(id) &&
                id > 0);
            /*
             * IDs de DetalleEquipo que deben resolverse
             * hasta su equipo padre.
             */
            const detalleIds = logs
                .filter((log) => log.entity ===
                "DetalleEquipo")
                .map((log) => Number(log.entityId))
                .filter((id) => Number.isInteger(id) &&
                id > 0);
            let equipoIdsDesdeDetalle = [];
            if (detalleIds.length > 0) {
                const detalles = await prisma.detalleEquipo.findMany({
                    where: {
                        id: {
                            in: detalleIds,
                        },
                    },
                    select: {
                        idEquipo: true,
                    },
                });
                equipoIdsDesdeDetalle =
                    detalles
                        .map((detalle) => detalle.idEquipo)
                        .filter((id) => Number.isInteger(id) &&
                        id > 0);
            }
            /*
             * =====================================================
             * 2. ACTIVIDAD AUTOMÁTICA — EquipoAgenteEvento
             * =====================================================
             *
             * El agente no usa AuditLog.actorId.
             * Guarda el técnico dentro de:
             *
             * metadata.tecnicoInstaladorId
             */
            let equipoIdsDesdeAgente = [];
            /*
             * Solo buscamos eventos asociados a un técnico
             * cuando se seleccionó auditTecnicoId.
             */
            if (q.auditTecnicoId) {
                const tiposEventoAgente = q.auditAction === "CREATE"
                    ? [
                        "INVENTORY_CREATED",
                    ]
                    : q.auditAction === "UPDATE"
                        ? [
                            "INVENTORY_SYNC",
                            "REVISION_SOLICITANTE",
                        ]
                        : [
                            "INVENTORY_CREATED",
                            "INVENTORY_SYNC",
                            "REVISION_SOLICITANTE",
                        ];
                const eventosAgente = await prisma.equipoAgenteEvento.findMany({
                    where: {
                        tipo: {
                            in: tiposEventoAgente,
                        },
                        /*
                         * Filtro JSON de PostgreSQL mediante Prisma.
                         */
                        metadata: {
                            path: [
                                "tecnicoInstaladorId",
                            ],
                            equals: q.auditTecnicoId,
                        },
                        ...(q.auditFrom || q.auditTo
                            ? {
                                createdAt: {
                                    ...(q.auditFrom
                                        ? {
                                            gte: q.auditFrom,
                                        }
                                        : {}),
                                    ...(q.auditTo
                                        ? {
                                            lte: q.auditTo,
                                        }
                                        : {}),
                                },
                            }
                            : {}),
                    },
                    select: {
                        equipoId: true,
                    },
                });
                equipoIdsDesdeAgente =
                    eventosAgente
                        .map((evento) => evento.equipoId)
                        .filter((id) => Number.isInteger(id) &&
                        id > 0);
            }
            /*
             * =====================================================
             * 3. UNIFICAR RESULTADOS
             * =====================================================
             */
            auditEquipoIds =
                Array.from(new Set([
                    ...equipoIdsDirectos,
                    ...equipoIdsDesdeDetalle,
                    ...equipoIdsDesdeAgente,
                ]));
        }
        const searchText = String(q.search ?? "").trim();
        const searchRutClean = normalizeRutSearch(searchText);
        const searchRutDash = rutWithDash(searchText);
        const searchMacClean = normalizeMacSearch(searchText);
        let solicitanteIdsByRut = [];
        if (searchRutClean.length >= 5) {
            const rowsRut = await prisma.$queryRaw `
    SELECT id_solicitante
    FROM "Solicitante"
    WHERE rut IS NOT NULL
      AND REGEXP_REPLACE(UPPER(rut), '[^0-9K]', '', 'g') LIKE ${`%${searchRutClean}%`}
  `;
            solicitanteIdsByRut = rowsRut.map((r) => r.id_solicitante);
        }
        const andConditions = [];
        /*
     * Ocultar equipos asociados a empresas inactivas.
     */
        andConditions.push(buildEquipoEmpresaActivaWhere());
        /* =========================
           Restricción por rol CLIENTE
        ========================= */
        if (user?.rol === "CLIENTE") {
            const empresaClienteId = Number(user.empresaId);
            andConditions.push({
                OR: [
                    {
                        empresaId: empresaClienteId,
                    },
                    {
                        empresaId: null,
                        solicitante: {
                            is: {
                                empresaId: empresaClienteId,
                            },
                        },
                    },
                ],
            });
        }
        else if (q.empresaId) {
            andConditions.push({
                OR: [
                    {
                        empresaId: q.empresaId,
                    },
                    {
                        empresaId: null,
                        solicitante: {
                            is: {
                                empresaId: q.empresaId,
                            },
                        },
                    },
                ],
            });
        }
        /* =========================
           Filtro por nombre empresa
        ========================= */
        if (q.empresaName) {
            andConditions.push({
                OR: [
                    {
                        empresa: {
                            is: {
                                nombre: {
                                    contains: q.empresaName,
                                    mode: INS,
                                },
                            },
                        },
                    },
                    {
                        empresaId: null,
                        solicitante: {
                            is: {
                                empresa: {
                                    is: {
                                        nombre: {
                                            contains: q.empresaName,
                                            mode: INS,
                                        },
                                    },
                                },
                            },
                        },
                    },
                ],
            });
        }
        /* =========================
           Filtros directos
        ========================= */
        if (q.solicitanteId) {
            andConditions.push({
                idSolicitante: q.solicitanteId,
            });
        }
        if (q.marca) {
            andConditions.push({
                marca: {
                    equals: q.marca,
                    mode: INS,
                },
            });
        }
        if (q.tipo) {
            andConditions.push({
                tipo: q.tipo,
            });
        }
        if (q.propiedad) {
            andConditions.push({
                propiedad: q.propiedad,
            });
        }
        if (q.propietarioExterno) {
            andConditions.push({
                propietarioExterno: {
                    contains: q.propietarioExterno,
                    mode: INS,
                },
            });
        }
        if (q.anioPc) {
            andConditions.push({
                anioPc: q.anioPc,
            });
        }
        if (q.anioPcDesde || q.anioPcHasta) {
            andConditions.push({
                anioPc: {
                    ...(q.anioPcDesde ? { gte: q.anioPcDesde } : {}),
                    ...(q.anioPcHasta ? { lte: q.anioPcHasta } : {}),
                },
            });
        }
        if (q.anioPcOrigen) {
            andConditions.push({
                anioPcOrigen: q.anioPcOrigen,
            });
        }
        if (q.estado) {
            andConditions.push({
                estado: q.estado,
            });
        }
        /* =========================
           Fechas
        ========================= */
        if (q.createdFrom || q.createdTo) {
            andConditions.push({
                createdAt: {
                    ...(q.createdFrom ? { gte: q.createdFrom } : {}),
                    ...(q.createdTo ? { lte: q.createdTo } : {}),
                },
            });
        }
        if (q.updatedFrom || q.updatedTo) {
            andConditions.push({
                updatedAt: {
                    ...(q.updatedFrom ? { gte: q.updatedFrom } : {}),
                    ...(q.updatedTo ? { lte: q.updatedTo } : {}),
                },
            });
        }
        /* =========================
       Filtro por fecha de mantención
        ========================= */
        /**
         * Este filtro muestra solo equipos que tengan al menos una mantención
         * registrada dentro del rango indicado.
         *
         * No filtra por fecha de creación/edición del equipo.
         * Filtra por EquipoMantencion.fechaInicio.
         */
        if (q.mantencionDesde || q.mantencionHasta) {
            andConditions.push({
                equipoMantenciones: {
                    some: {
                        fechaInicio: {
                            ...(q.mantencionDesde
                                ? { gte: new Date(`${q.mantencionDesde}T00:00:00.000-04:00`) }
                                : {}),
                            ...(q.mantencionHasta
                                ? { lte: new Date(`${q.mantencionHasta}T23:59:59.999-04:00`) }
                                : {}),
                        },
                    },
                },
            });
        }
        /* =========================
        Filtro Mant.General RIDS
        ========================= */
        if (q.mantGeneral === "INSTALADO") {
            andConditions.push({
                mantGeneralInstalado: true,
            });
        }
        if (q.mantGeneral === "NO_INSTALADO") {
            andConditions.push({
                mantGeneralInstalado: false,
            });
        }
        if (q.mantGeneralDesde || q.mantGeneralHasta) {
            andConditions.push({
                mantGeneralInstalado: true,
            });
            andConditions.push({
                mantGeneralLastSeenAt: {
                    not: null,
                },
            });
            andConditions.push({
                mantGeneralLastSeenAt: {
                    ...(q.mantGeneralDesde
                        ? { gte: new Date(`${q.mantGeneralDesde}T00:00:00.000-04:00`) }
                        : {}),
                    ...(q.mantGeneralHasta
                        ? { lte: new Date(`${q.mantGeneralHasta}T23:59:59.999-04:00`) }
                        : {}),
                },
            });
        }
        /* =========================
        Filtro Agente / Script RIDS
        ========================= */
        /*
     * Mismo criterio que el dashboard de agentes: ACTIVO / SIN_CONEXION según
     * el umbral AGENT_OFFLINE_AFTER_HOURS, y los desinstalados aparte.
     */
        const limiteConexionAgente = new Date(Date.now() - horasSinConexionAgente() * 60 * 60 * 1000);
        if (q.agente === "INSTALADO") {
            andConditions.push({
                lastSeenAt: {
                    not: null,
                },
                estadoAgente: {
                    not: "DESINSTALADO",
                },
            });
        }
        if (q.agente === "NO_INSTALADO") {
            andConditions.push({
                lastSeenAt: null,
            });
        }
        if (q.agente === "ACTIVO") {
            andConditions.push({
                lastSeenAt: {
                    gte: limiteConexionAgente,
                },
                estadoAgente: {
                    not: "DESINSTALADO",
                },
            });
        }
        if (q.agente === "SIN_CONEXION") {
            andConditions.push({
                lastSeenAt: {
                    lt: limiteConexionAgente,
                },
                estadoAgente: {
                    not: "DESINSTALADO",
                },
            });
        }
        if (q.agente === "DESINSTALADO") {
            andConditions.push({
                estadoAgente: "DESINSTALADO",
            });
        }
        if (q.agenteDesde || q.agenteHasta) {
            andConditions.push({
                lastSeenAt: {
                    ...(q.agenteDesde
                        ? { gte: new Date(`${q.agenteDesde}T00:00:00.000Z`) }
                        : {}),
                    ...(q.agenteHasta
                        ? { lte: new Date(`${q.agenteHasta}T23:59:59.999Z`) }
                        : {}),
                },
            });
        }
        /* =========================
       Búsqueda por campo específico (selector «Buscar en:»)
    ========================= */
        const campoBusqueda = q.searchField ?? "GENERAL";
        if (searchText && campoBusqueda !== "GENERAL") {
            andConditions.push(buildBusquedaPorCampo(campoBusqueda, searchText, INS, solicitanteIdsByRut));
        }
        /* =========================
           Búsqueda general
        ========================= */
        if (searchText && campoBusqueda === "GENERAL") {
            const orConditions = [
                // Datos principales del equipo
                {
                    serial: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    marca: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    modelo: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    procesador: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    ram: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    disco: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    propiedad: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    propietarioExterno: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    anioPcOrigen: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                // Detalle técnico del equipo
                ...buildDetalleEquipoSearchOR(searchText, INS),
                /*
         * Adicional — tipo
         */
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    tipo: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                /*
                 * Adicional — descripción
                 */
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    descripcion: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                /*
                 * Adicional — serial
                 */
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    serialAdicional: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                /*
                 * Nuevos campos.
                 */
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    nombre: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    marca: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    modelo: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    macAddress: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    ipAddress: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                {
                    adicionalesRelacion: {
                        some: {
                            adicional: {
                                is: {
                                    hostname: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                // Solicitante
                {
                    solicitante: {
                        is: {
                            nombre: {
                                contains: searchText,
                                mode: INS,
                            },
                        },
                    },
                },
                {
                    solicitante: {
                        is: {
                            email: {
                                contains: searchText,
                                mode: INS,
                            },
                        },
                    },
                },
                {
                    solicitante: {
                        is: {
                            rut: {
                                contains: searchText,
                                mode: INS,
                            },
                        },
                    },
                },
                // Empresa
                {
                    solicitante: {
                        is: {
                            empresa: {
                                is: {
                                    nombre: {
                                        contains: searchText,
                                        mode: INS,
                                    },
                                },
                            },
                        },
                    },
                },
                // Agente / Script RIDS
                {
                    hostname: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    usuarioActual: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    dominio: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    localIp: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    publicIp: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    macAddress: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    agenteVersion: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                // Mant.General RIDS
                {
                    mantGeneralVersion: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    mantGeneralConfigPath: {
                        contains: searchText,
                        mode: INS,
                    },
                },
                {
                    mantGeneralExePath: {
                        contains: searchText,
                        mode: INS,
                    },
                },
            ];
            // Si el texto de búsqueda coincide con tipos de equipo, también incluirlos en el OR
            const tiposDesdeBusqueda = obtenerTiposEquipoDesdeBusqueda(searchText);
            if (tiposDesdeBusqueda.length > 0) {
                orConditions.push({
                    tipo: {
                        in: tiposDesdeBusqueda,
                    },
                });
            }
            if (searchRutDash) {
                orConditions.push({
                    solicitante: {
                        is: {
                            rut: {
                                contains: searchRutDash,
                                mode: INS,
                            },
                        },
                    },
                });
            }
            if (searchRutClean) {
                orConditions.push({
                    solicitante: {
                        is: {
                            rut: {
                                contains: searchRutClean,
                                mode: INS,
                            },
                        },
                    },
                });
            }
            if (searchMacClean.length >= 6) {
                orConditions.push({
                    detalle: {
                        is: {
                            macWifi: {
                                contains: searchMacClean,
                                mode: INS,
                            },
                        },
                    },
                }, {
                    detalle: {
                        is: {
                            redEthernet: {
                                contains: searchMacClean,
                                mode: INS,
                            },
                        },
                    },
                });
            }
            if (solicitanteIdsByRut.length > 0) {
                orConditions.push({
                    idSolicitante: {
                        in: solicitanteIdsByRut,
                    },
                });
            }
            if (Number.isFinite(Number(searchText))) {
                orConditions.push({
                    id_equipo: Number(searchText),
                });
            }
            const estadoMatch = Object.values(EstadoEquipo).find((estado) => estado.toLowerCase().includes(searchText.toLowerCase()));
            if (estadoMatch) {
                orConditions.push({
                    estado: estadoMatch,
                });
            }
            andConditions.push({
                OR: orConditions,
            });
        }
        /* =========================
       Filtro por auditoría
    ========================= */
        if (auditEquipoIds !== null) {
            andConditions.push({
                id_equipo: {
                    in: auditEquipoIds.length > 0 ? auditEquipoIds : [-1],
                },
            });
        }
        /* =========================
           Filtro: solicitantes con más de un equipo
           dentro del universo filtrado actual
        ========================= */
        let solicitanteMultiplesCountById = new Map();
        if (q.solicitanteMultiplesEquipos === "MULTIPLES") {
            const whereBaseMultiples = andConditions.length > 0
                ? {
                    AND: [
                        ...andConditions,
                        {
                            idSolicitante: {
                                not: null,
                            },
                        },
                    ],
                }
                : {
                    idSolicitante: {
                        not: null,
                    },
                };
            const agrupados = await prisma.equipo.groupBy({
                by: ["idSolicitante"],
                where: whereBaseMultiples,
                _count: {
                    id_equipo: true,
                },
                having: {
                    id_equipo: {
                        _count: {
                            gt: 1,
                        },
                    },
                },
            });
            const solicitanteIdsMultiplesEquipos = agrupados
                .map((item) => item.idSolicitante)
                .filter((id) => typeof id === "number" &&
                Number.isInteger(id) &&
                id > 0);
            solicitanteMultiplesCountById = new Map(agrupados
                .filter((item) => typeof item.idSolicitante === "number")
                .map((item) => [
                item.idSolicitante,
                item._count.id_equipo,
            ]));
            andConditions.push({
                idSolicitante: {
                    in: solicitanteIdsMultiplesEquipos.length > 0
                        ? solicitanteIdsMultiplesEquipos
                        : [-1],
                },
            });
        }
        /* =========================
           WHERE final
        ========================= */
        const where = andConditions.length > 0
            ? {
                AND: andConditions,
            }
            : {};
        // Si el cliente está filtrando por empresaId, forzamos que solo vea esa empresa (incluso si intenta usar empresaName para evadirlo)
        const orderBy = q.solicitanteMultiplesEquipos === "MULTIPLES"
            ? [
                {
                    idSolicitante: "asc",
                },
                {
                    empresaId: "asc",
                },
                {
                    id_equipo: "asc",
                },
            ]
            : mapOrderBy(q.sortBy, q.sortDir);
        const skip = (q.page - 1) * q.pageSize;
        const total = await prisma.equipo.count({ where });
        if (q.mode === "selector") {
            const items = await prisma.equipo.findMany({
                where,
                select: {
                    id_equipo: true,
                    serial: true,
                    marca: true,
                    modelo: true,
                    tipo: true,
                    estado: true,
                    observaciones: true,
                    anioPc: true,
                    anioPcOrigen: true,
                    propiedad: true,
                    propietarioExterno: true,
                    /* =========================================
                       EMPRESA DIRECTA DEL EQUIPO
                    ========================================= */
                    empresaId: true,
                    empresa: {
                        select: {
                            id_empresa: true,
                            nombre: true,
                            isActive: true,
                        },
                    },
                    /* =========================================
                       SOLICITANTE DEL EQUIPO
                    ========================================= */
                    idSolicitante: true,
                    solicitante: {
                        select: {
                            id_solicitante: true,
                            nombre: true,
                            email: true,
                            rut: true,
                            empresaId: true,
                            empresa: {
                                select: {
                                    id_empresa: true,
                                    nombre: true,
                                    isActive: true,
                                },
                            },
                        },
                    },
                    /* =========================================
                       MANT.GENERAL
                    ========================================= */
                    mantGeneralInstalado: true,
                    mantGeneralVersion: true,
                    mantGeneralLastSeenAt: true,
                    /* =========================================
                       AGENTE
                    ========================================= */
                    hostname: true,
                    usuarioActual: true,
                    lastSeenAt: true,
                    agenteActivo: true,
                    estadoAgente: true,
                    agenteVersion: true,
                },
                orderBy,
                skip,
                take: q.pageSize,
            });
            return res.json({
                page: q.page,
                pageSize: q.pageSize,
                total,
                totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
                items,
            });
        }
        const rows = await prisma.equipo.findMany({
            where,
            include: {
                empresa: true,
                solicitante: {
                    include: {
                        empresa: true,
                    },
                },
                detalle: true,
                adicionalesRelacion: {
                    include: {
                        adicional: true,
                    },
                    orderBy: [
                        {
                            adicional: {
                                tipo: "asc",
                            },
                        },
                        {
                            id: "asc",
                        },
                    ],
                },
                _count: {
                    select: {
                        softwares: true,
                        agenteEventos: true,
                    },
                },
            },
            orderBy,
            skip,
            take: q.pageSize,
        });
        return res.json({
            page: q.page,
            pageSize: q.pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
            items: rows.map((row) => {
                const item = flattenRow(row);
                return {
                    ...item,
                    totalEquiposSolicitante: q.solicitanteMultiplesEquipos === "MULTIPLES" &&
                        row.idSolicitante
                        ? solicitanteMultiplesCountById.get(row.idSolicitante) ?? null
                        : null,
                };
            }),
        });
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            return res.status(400).json({
                error: "Parámetros inválidos",
                details: err.flatten(),
            });
        }
        return res.status(500).json({ error: "Error al listar equipos" });
    }
}
/* ================== CREATE (single o bulk) ================== */
export async function createEquipo(req, res) {
    try {
        const parsed = createEquiposRequestSchema.parse(req.body);
        const equiposToCreate = Array.isArray(parsed)
            ? parsed
            : "equipos" in parsed
                ? parsed.equipos
                : [parsed];
        const created = [];
        const errors = [];
        // transacción para que sea más estable
        for (const data of equiposToCreate) {
            try {
                const existe = await prisma.equipo.findUnique({
                    where: { serial: data.serial },
                });
                if (existe) {
                    errors.push({
                        serial: data.serial,
                        error: "Ya existe un equipo con ese serial",
                    });
                    continue;
                }
                if (data.empresaId) {
                    const empresa = await prisma.empresa.findUnique({
                        where: {
                            id_empresa: data.empresaId,
                        },
                        select: {
                            id_empresa: true,
                            isActive: true,
                        },
                    });
                    if (!empresa) {
                        errors.push({
                            serial: data.serial,
                            error: "La empresa no existe",
                        });
                        continue;
                    }
                    if (!empresa.isActive) {
                        errors.push({
                            serial: data.serial,
                            error: "La empresa está inactiva y no puede recibir equipos.",
                        });
                        continue;
                    }
                }
                let idSolicitanteFinal = data.idSolicitante ?? null;
                if (data.idSolicitante) {
                    const solicitante = await prisma.solicitante.findUnique({
                        where: {
                            id_solicitante: data.idSolicitante,
                        },
                        select: {
                            id_solicitante: true,
                            isActive: true,
                            deletedAt: true,
                            empresa: {
                                select: {
                                    isActive: true,
                                },
                            },
                        },
                    });
                    if (!solicitante ||
                        !solicitante.isActive ||
                        solicitante.deletedAt ||
                        !solicitante.empresa.isActive) {
                        errors.push({
                            serial: data.serial,
                            error: "El solicitante o su empresa se encuentran inactivos.",
                        });
                        continue;
                    }
                }
                if (data.empresaId !== undefined) {
                    const empresa = await prisma.empresa.findUnique({
                        where: {
                            id_empresa: data.empresaId,
                        },
                        select: {
                            id_empresa: true,
                            isActive: true,
                        },
                    });
                    if (!empresa) {
                        return res.status(404).json({
                            error: "La empresa no existe",
                        });
                    }
                    if (!empresa.isActive) {
                        return res.status(409).json({
                            code: "EMPRESA_INACTIVA",
                            error: "No se puede asignar el equipo a una empresa inactiva.",
                        });
                    }
                }
                if (data.idSolicitante !== undefined &&
                    data.idSolicitante !== null) {
                    const solicitante = await prisma.solicitante.findUnique({
                        where: {
                            id_solicitante: data.idSolicitante,
                        },
                        select: {
                            id_solicitante: true,
                            isActive: true,
                            deletedAt: true,
                            empresa: {
                                select: {
                                    isActive: true,
                                },
                            },
                        },
                    });
                    if (!solicitante ||
                        !solicitante.isActive ||
                        solicitante.deletedAt ||
                        !solicitante.empresa.isActive) {
                        return res.status(409).json({
                            code: "SOLICITANTE_O_EMPRESA_INACTIVA",
                            error: "No se puede asignar el equipo a un solicitante o empresa inactivos.",
                        });
                    }
                }
                if (!idSolicitanteFinal && data.empresaId) {
                    idSolicitanteFinal = await ensurePlaceholderSolicitante(data.empresaId);
                }
                const bodyTieneAnioPc = Object.prototype.hasOwnProperty.call(data, "anioPc");
                const anioPcManual = bodyTieneAnioPc
                    ? normalizarAnioPc(data.anioPc)
                    : null;
                const calculoAnioPc = calcularAnioPcDesdeSerial(data.serial, data.marca, data.modelo);
                const anioPcFinal = bodyTieneAnioPc
                    ? anioPcManual
                    : calculoAnioPc.anioPc;
                const anioPcOrigenFinal = bodyTieneAnioPc
                    ? anioPcManual
                        ? "MANUAL"
                        : "NO_DETERMINADO"
                    : calculoAnioPc.anioPc
                        ? "AUTO"
                        : "NO_DETERMINADO";
                const propiedadNormalizada = normalizarPropiedadEquipo(data.propiedad);
                const propietarioExternoNormalizado = normalizarPropietarioExterno(propiedadNormalizada, data.propietarioExterno);
                // Si no se dio ni idSolicitante ni empresaId, el equipo quedará sin solicitante (idSolicitante = null), lo cual es permitido. Luego se podrá reasignar desde el update indicando el idSolicitante o la empresaId para conectar al placeholder.
                const equipo = await prisma.equipo.create({
                    data: {
                        empresaId: data.empresaId ?? null,
                        tipo: data.tipo,
                        marca: data.marca,
                        modelo: data.modelo,
                        anioPc: anioPcFinal,
                        anioPcOrigen: anioPcOrigenFinal,
                        serial: data.serial,
                        procesador: data.procesador,
                        ram: data.ram,
                        disco: data.disco,
                        propiedad: propiedadNormalizada,
                        propietarioExterno: propietarioExternoNormalizado,
                        idSolicitante: idSolicitanteFinal,
                        estado: data.estado,
                        observaciones: data.observaciones?.trim() || null,
                        detalle: {
                            create: {
                                macWifi: data.macWifi ?? null,
                                redEthernet: data.redEthernet ?? null,
                                so: data.so ?? null,
                                tipoDd: data.tipoDd ?? null,
                                estadoAlm: data.estadoAlm ?? null,
                                office: data.office ?? null,
                                teamViewer: data.teamViewer ?? null,
                                claveTv: data.claveTv ?? null,
                                revisado: normalizeDateOnly(data.revisado),
                                adminRidsUsuario: data.adminRidsUsuario ?? null,
                                adminRidsPassword: data.adminRidsPassword ?? null,
                                usuarioEmpresa: data.usuarioEmpresa ?? null,
                                passwordEmpresa: data.passwordEmpresa ?? null,
                                usuarioPersonal: data.usuarioPersonal ?? null,
                                passwordPersonal: data.passwordPersonal ?? null,
                            },
                        },
                    },
                    include: {
                        solicitante: {
                            include: {
                                empresa: true,
                            },
                        },
                        detalle: true,
                        adicionalesRelacion: {
                            include: {
                                adicional: true,
                            },
                        },
                    },
                });
                created.push({
                    ...equipo,
                    adicionales: flattenAdicionalesRelacion(equipo.adicionalesRelacion),
                });
            }
            catch (e) {
                errors.push({
                    serial: data.serial,
                    error: e?.message ?? "Error desconocido",
                });
            }
        }
        clearCache();
        return res.status(201).json({
            ok: true,
            totalReceived: equiposToCreate.length,
            totalCreated: created.length,
            totalErrors: errors.length,
            created,
            errors,
        });
    }
    catch (err) {
        console.error("createEquipo error:", err);
        if (err instanceof z.ZodError) {
            return res.status(400).json({
                error: "Datos inválidos",
                details: err.flatten(),
            });
        }
        return res.status(500).json({ error: "Error al crear equipo(s)" });
    }
}
/* ================== READ ONE ================== */
export async function getEquipoById(req, res) {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id) || id <= 0) {
            return res.status(400).json({ error: "ID inválido" });
        }
        const user = req.user;
        const equipo = await prisma.equipo.findUnique({
            where: { id_equipo: id },
            include: {
                empresa: true,
                solicitante: { include: { empresa: true } },
                detalle: true,
                adicionalesRelacion: {
                    include: {
                        adicional: true,
                    },
                    orderBy: {
                        id: "asc",
                    },
                },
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
            },
        });
        if (!equipo)
            return res.status(404).json({ error: "Equipo no encontrado" });
        const empresaEquipo = equipo.empresa ??
            equipo.solicitante?.empresa ??
            null;
        if (empresaEquipo &&
            empresaEquipo.isActive === false) {
            return res.status(404).json({
                error: "Equipo no encontrado",
            });
        }
        // Si es CLIENTE, valida que el equipo sea de su empresa
        if (user?.rol === "CLIENTE") {
            const empresaEquipoId = equipo.empresaId ??
                equipo.solicitante?.empresaId ??
                null;
            if (!empresaEquipoId || empresaEquipoId !== user.empresaId) {
                return res.status(403).json({ error: "No autorizado" });
            }
        }
        // Busca el log CREATE (primero en el tiempo)
        const createLog = await prisma.auditLog.findFirst({
            where: {
                entity: "Equipo",
                entityId: String(id),
                action: AuditAction.CREATE,
                ...(user?.rol === "CLIENTE" ? { empresaId: user.empresaId } : {}),
            },
            include: {
                actor: { select: { id_tecnico: true, nombre: true, email: true } },
            },
            orderBy: { createdAt: "asc" },
        });
        return res.status(200).json({
            ...equipo,
            adicionales: flattenAdicionalesRelacion(equipo.adicionalesRelacion),
            creadoPor: createLog?.actor
                ? {
                    id_tecnico: createLog.actor.id_tecnico,
                    nombre: createLog.actor.nombre,
                    email: createLog.actor.email,
                }
                : null,
            // Si existe AuditLog CREATE, usa esa fecha.
            // Para equipos antiguos usa Equipo.createdAt.
            creadoEn: createLog?.createdAt ??
                equipo.createdAt ??
                null,
            // Permite al frontend saber si el autor y fecha vienen de auditoría real.
            creacionAuditada: Boolean(createLog),
        });
    }
    catch (err) {
        console.error("getEquipoById error:", err);
        return res.status(500).json({ error: "Error al obtener equipo" });
    }
}
/* ================== UPDATE ================== */
export async function updateEquipo(req, res) {
    try {
        const id = Number(req.params.id);
        if (isNaN(id))
            return res.status(400).json({ error: "ID inválido" });
        const data = equipoUpdateSchema.parse(req.body);
        const { macWifi, redEthernet, so, tipoDd, estadoAlm, office, teamViewer, claveTv, revisado, adminRidsUsuario, adminRidsPassword, usuarioEmpresa, passwordEmpresa, usuarioPersonal, passwordPersonal, anioPc, anioPcOrigen, ...equipoData } = data;
        // Validar empresaId si viene
        const equipoActual = await prisma.equipo.findUnique({
            where: { id_equipo: id },
            select: {
                id_equipo: true,
                empresaId: true,
                idSolicitante: true,
                anioPc: true,
                anioPcOrigen: true,
                serial: true,
                marca: true,
                modelo: true,
                procesador: true,
                propiedad: true,
                propietarioExterno: true,
                solicitante: {
                    select: {
                        id_solicitante: true,
                        empresaId: true,
                    },
                },
            },
        });
        if (!equipoActual) {
            return res.status(404).json({ error: "Equipo no encontrado" });
        }
        const empresaIdFinal = data.empresaId ??
            equipoActual.empresaId ??
            equipoActual.solicitante?.empresaId ??
            null;
        if (!empresaIdFinal) {
            return res.status(400).json({
                error: "El equipo debe quedar asociado a una empresa.",
            });
        }
        const empresaFinal = await prisma.empresa.findUnique({
            where: {
                id_empresa: empresaIdFinal,
            },
            select: {
                id_empresa: true,
                nombre: true,
                isActive: true,
            },
        });
        if (!empresaFinal) {
            return res.status(404).json({
                error: "La empresa seleccionada no existe.",
            });
        }
        if (!empresaFinal.isActive) {
            return res.status(409).json({
                code: "EMPRESA_INACTIVA",
                error: "No se puede asignar el equipo a una empresa inactiva.",
            });
        }
        const propiedadFinal = normalizarPropiedadEquipo(data.propiedad ?? equipoActual.propiedad);
        const propietarioExternoFinal = normalizarPropietarioExterno(propiedadFinal, data.propietarioExterno ?? equipoActual.propietarioExterno);
        const procesadorFinal = equipoData.procesador ?? equipoActual.procesador;
        const modeloFinal = equipoData.modelo ?? equipoActual.modelo;
        const serialNuevo = equipoData.serial?.trim().toUpperCase();
        if (serialNuevo && serialNuevo !== equipoActual.serial?.trim().toUpperCase()) {
            const serialDuplicado = await prisma.equipo.findFirst({
                where: {
                    serial: serialNuevo,
                    NOT: {
                        id_equipo: id,
                    },
                },
                select: {
                    id_equipo: true,
                    serial: true,
                },
            });
            if (serialDuplicado) {
                return res.status(409).json({
                    ok: false,
                    code: "SERIAL_DUPLICADO",
                    field: "serial",
                    serial: serialNuevo,
                    error: `Ya existe un equipo registrado con el serial ${serialNuevo}`,
                    message: `Ya existe un equipo registrado con el serial ${serialNuevo}`,
                });
            }
            equipoData.serial = serialNuevo;
        }
        let solicitanteIdFinal;
        if (data.idSolicitante !== undefined &&
            data.idSolicitante !== null) {
            const solicitante = await prisma.solicitante.findUnique({
                where: {
                    id_solicitante: data.idSolicitante,
                },
                select: {
                    id_solicitante: true,
                    empresaId: true,
                    isActive: true,
                    deletedAt: true,
                    empresa: {
                        select: {
                            id_empresa: true,
                            isActive: true,
                        },
                    },
                },
            });
            if (!solicitante) {
                return res.status(404).json({
                    error: "El solicitante seleccionado no existe.",
                });
            }
            if (!solicitante.isActive ||
                solicitante.deletedAt ||
                !solicitante.empresa.isActive) {
                return res.status(409).json({
                    code: "SOLICITANTE_INACTIVO",
                    error: "El solicitante seleccionado o su empresa se encuentran inactivos.",
                });
            }
            if (solicitante.empresaId !== empresaIdFinal) {
                return res.status(409).json({
                    code: "SOLICITANTE_EMPRESA_NO_COINCIDE",
                    error: "El solicitante seleccionado no pertenece a la empresa del equipo.",
                });
            }
            solicitanteIdFinal = solicitante.id_solicitante;
        }
        else if (data.idSolicitante === null ||
            data.empresaId !== undefined) {
            /*
             * Si se cambió la empresa sin indicar solicitante,
             * usamos el placeholder de esa empresa.
             */
            solicitanteIdFinal =
                await ensurePlaceholderSolicitante(empresaIdFinal);
        }
        else {
            /*
             * No se modificó ni empresa ni solicitante.
             * Conservamos el solicitante actual solo si pertenece
             * a la empresa final.
             */
            const solicitanteActualId = equipoActual.idSolicitante;
            if (solicitanteActualId) {
                const solicitanteActual = await prisma.solicitante.findUnique({
                    where: {
                        id_solicitante: solicitanteActualId,
                    },
                    select: {
                        id_solicitante: true,
                        empresaId: true,
                        isActive: true,
                        deletedAt: true,
                        empresa: {
                            select: {
                                isActive: true,
                            },
                        },
                    },
                });
                const actualValido = solicitanteActual &&
                    solicitanteActual.empresaId ===
                        empresaIdFinal &&
                    solicitanteActual.isActive &&
                    !solicitanteActual.deletedAt &&
                    solicitanteActual.empresa.isActive;
                solicitanteIdFinal = actualValido
                    ? solicitanteActual.id_solicitante
                    : await ensurePlaceholderSolicitante(empresaIdFinal);
            }
            else {
                solicitanteIdFinal =
                    await ensurePlaceholderSolicitante(empresaIdFinal);
            }
        }
        const serialFinal = equipoData.serial ?? equipoActual.serial;
        const marcaFinal = equipoData.marca ?? equipoActual.marca;
        const bodyTieneAnioPc = Object.prototype.hasOwnProperty.call(data, "anioPc");
        let anioPcFinal = equipoActual.anioPc;
        let anioPcOrigenFinal = equipoActual.anioPcOrigen ?? "NO_DETERMINADO";
        const cambioDatosCalculo = equipoData.serial !== undefined ||
            equipoData.marca !== undefined ||
            equipoData.modelo !== undefined ||
            equipoData.procesador !== undefined;
        if (bodyTieneAnioPc) {
            const anioPcManual = normalizarAnioPc(anioPc);
            anioPcFinal = anioPcManual;
            anioPcOrigenFinal = anioPcManual ? "MANUAL" : "NO_DETERMINADO";
        }
        else if (equipoActual.anioPcOrigen !== "MANUAL" && cambioDatosCalculo) {
            const calculoAnioPc = calcularAnioPcDesdeSerial(serialFinal, marcaFinal, modeloFinal, procesadorFinal);
            anioPcFinal = calculoAnioPc.anioPc;
            anioPcOrigenFinal = calculoAnioPc.anioPcOrigen;
        }
        // Si se dio empresaId pero no idSolicitante, conectamos al placeholder de esa empresa
        const actualizado = await prisma.equipo.update({
            where: { id_equipo: id },
            data: {
                empresaId: empresaIdFinal,
                idSolicitante: solicitanteIdFinal,
                ...(equipoData.tipo ? { tipo: equipoData.tipo } : {}),
                ...(equipoData.serial ? { serial: equipoData.serial } : {}),
                ...(equipoData.marca ? { marca: equipoData.marca } : {}),
                ...(equipoData.modelo ? { modelo: equipoData.modelo } : {}),
                ...(equipoData.procesador ? { procesador: equipoData.procesador } : {}),
                ...(equipoData.ram ? { ram: equipoData.ram } : {}),
                ...(equipoData.disco ? { disco: equipoData.disco } : {}),
                propiedad: propiedadFinal,
                propietarioExterno: propietarioExternoFinal,
                ...(equipoData.estado !== undefined ? { estado: equipoData.estado } : {}),
                ...(equipoData.observaciones !== undefined ? { observaciones: equipoData.observaciones } : {}),
                anioPc: anioPcFinal,
                anioPcOrigen: anioPcOrigenFinal,
                detalle: {
                    upsert: {
                        create: {
                            macWifi: macWifi ?? null,
                            redEthernet: redEthernet ?? null,
                            so: so ?? null,
                            tipoDd: tipoDd ?? null,
                            estadoAlm: estadoAlm ?? null,
                            office: office ?? null,
                            teamViewer: teamViewer ?? null,
                            claveTv: claveTv ?? null,
                            revisado: normalizeDateOnly(revisado),
                            adminRidsUsuario: adminRidsUsuario ?? null,
                            adminRidsPassword: adminRidsPassword ?? null,
                            usuarioEmpresa: usuarioEmpresa ?? null,
                            passwordEmpresa: passwordEmpresa ?? null,
                            usuarioPersonal: usuarioPersonal ?? null,
                            passwordPersonal: passwordPersonal ?? null,
                        },
                        update: {
                            ...(macWifi !== undefined ? { macWifi: macWifi || null } : {}),
                            ...(redEthernet !== undefined ? { redEthernet: redEthernet || null } : {}),
                            ...(so !== undefined ? { so: so || null } : {}),
                            ...(tipoDd !== undefined ? { tipoDd: tipoDd || null } : {}),
                            ...(estadoAlm !== undefined ? { estadoAlm: estadoAlm || null } : {}),
                            ...(office !== undefined ? { office: office || null } : {}),
                            ...(teamViewer !== undefined ? { teamViewer: teamViewer || null } : {}),
                            ...(claveTv !== undefined ? { claveTv: claveTv || null } : {}),
                            ...(revisado !== undefined ? { revisado: normalizeDateOnly(revisado) } : {}),
                            ...(adminRidsUsuario !== undefined ? { adminRidsUsuario: adminRidsUsuario || null } : {}),
                            ...(adminRidsPassword !== undefined ? { adminRidsPassword: adminRidsPassword || null } : {}),
                            ...(usuarioEmpresa !== undefined ? { usuarioEmpresa: usuarioEmpresa || null } : {}),
                            ...(passwordEmpresa !== undefined ? { passwordEmpresa: passwordEmpresa || null } : {}),
                            ...(usuarioPersonal !== undefined ? { usuarioPersonal: usuarioPersonal || null } : {}),
                            ...(passwordPersonal !== undefined ? { passwordPersonal: passwordPersonal || null } : {}),
                        },
                    },
                },
            },
            include: {
                solicitante: {
                    include: {
                        empresa: true,
                    },
                },
                detalle: true,
                adicionalesRelacion: {
                    include: {
                        adicional: true,
                    },
                },
            },
        });
        clearCache();
        return res.status(200).json({
            ...actualizado,
            adicionales: flattenAdicionalesRelacion(actualizado.adicionalesRelacion),
        });
    }
    catch (err) {
        console.error("updateEquipo error:", err);
        if (err?.code === "P2025") {
            return res.status(404).json({ error: "Equipo no encontrado" });
        }
        if (err?.code === "P2002") {
            return res.status(409).json({
                ok: false,
                code: "SERIAL_DUPLICADO",
                field: "serial",
                error: "Ya existe un equipo registrado con ese serial",
                message: "Ya existe un equipo registrado con ese serial",
            });
        }
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: "Datos inválidos", details: err.flatten() });
        }
        return res.status(500).json({ error: "Error al actualizar equipo" });
    }
}
/* ================== DELETE ================== */
export async function deleteEquipo(req, res) {
    try {
        const id = Number(req.params.id);
        if (isNaN(id))
            return res.status(400).json({ error: "ID inválido" });
        await prisma.equipo.delete({ where: { id_equipo: id } });
        clearCache();
        return res.status(204).send();
    }
    catch (err) {
        console.error("deleteEquipo error:", err);
        if (err?.code === "P2025") {
            return res.status(404).json({ error: "Equipo no encontrado" });
        }
        return res.status(500).json({ error: "Error al eliminar equipo" });
    }
}
/* ================== CONFIRMAR REVISIÓN DE SOLICITANTE ================== */
// POST /api/equipos/:id/confirmar-solicitante  { accion: "MANTENER" | "USAR_DETECTADO" }
export async function confirmarSolicitanteEquipo(req, res) {
    const id = Number(req.params.id);
    const accion = req.body?.accion;
    if (accion !== "MANTENER" && accion !== "USAR_DETECTADO") {
        return res.status(400).json({ error: "Acción inválida." });
    }
    try {
        const equipo = await prisma.equipo.findUnique({
            where: { id_equipo: id },
            select: {
                id_equipo: true,
                idSolicitante: true,
                empresaId: true,
                solicitanteDetectadoId: true,
                solicitanteDetectadoEmail: true,
            },
        });
        if (!equipo) {
            return res.status(404).json({ error: "Equipo no encontrado" });
        }
        let idSolicitante = equipo.idSolicitante;
        let empresaId = equipo.empresaId;
        if (accion === "USAR_DETECTADO") {
            if (!equipo.solicitanteDetectadoId) {
                return res.status(400).json({
                    error: "El agente no encontró un solicitante para asignar.",
                });
            }
            const detectado = await prisma.solicitante.findUnique({
                where: { id_solicitante: equipo.solicitanteDetectadoId },
                select: {
                    id_solicitante: true,
                    empresaId: true,
                    isActive: true,
                    deletedAt: true,
                    deactivatedAt: true,
                },
            });
            if (!detectado || !detectado.isActive || detectado.deletedAt || detectado.deactivatedAt) {
                return res.status(400).json({
                    error: "El solicitante detectado ya no está activo.",
                });
            }
            idSolicitante = detectado.id_solicitante;
            empresaId = detectado.empresaId;
        }
        else if (!idSolicitante) {
            return res.status(400).json({
                error: "El equipo no tiene solicitante asignado: usa «Usar el detectado» o edita el equipo.",
            });
        }
        const tecnico = req.user?.id
            ? await prisma.tecnico.findUnique({
                where: { id_tecnico: req.user.id },
                select: { nombre: true },
            })
            : null;
        const actualizado = await prisma.equipo.update({
            where: { id_equipo: id },
            data: {
                idSolicitante,
                empresaId,
                requiereRevisionSolicitante: false,
                motivoRevisionSolicitante: null,
                solicitanteConfirmadoAt: new Date(),
                solicitanteConfirmadoId: idSolicitante,
                solicitanteConfirmadoEmail: equipo.solicitanteDetectadoEmail?.trim().toLowerCase() || null,
                solicitanteConfirmadoPor: tecnico?.nombre ?? req.user?.email ?? null,
            },
            select: {
                id_equipo: true,
                idSolicitante: true,
                empresaId: true,
            },
        });
        clearCache();
        return res.json({ ok: true, equipo: actualizado });
    }
    catch (err) {
        console.error("confirmarSolicitanteEquipo error:", err);
        return res.status(500).json({ error: "No fue posible confirmar el solicitante." });
    }
}
/* ================== EQUIPOS POR EMPRESA (MODAL) ================== */
// GET /api/empresas/:empresaId/equipos
export async function getEquiposByEmpresa(req, res) {
    try {
        const empresaId = Number(req.params.empresaId);
        const user = req.user;
        if (user?.rol === "CLIENTE" && empresaId !== user.empresaId) {
            return res.status(403).json({ error: "No autorizado" });
        }
        if (!Number.isInteger(empresaId) || empresaId <= 0) {
            return res.status(400).json({ error: "empresaId inválido" });
        }
        const empresa = await prisma.empresa.findUnique({
            where: {
                id_empresa: empresaId,
            },
            select: {
                id_empresa: true,
                isActive: true,
            },
        });
        if (!empresa) {
            return res.status(404).json({
                error: "Empresa no encontrada",
            });
        }
        if (!empresa.isActive) {
            return res.json({
                total: 0,
                items: [],
            });
        }
        const equipos = await prisma.equipo.findMany({
            where: {
                OR: [
                    {
                        empresaId,
                    },
                    {
                        empresaId: null,
                        solicitante: {
                            is: {
                                empresaId,
                                empresa: {
                                    is: {
                                        isActive: true,
                                    },
                                },
                            },
                        },
                    },
                ],
            },
            include: {
                solicitante: {
                    select: {
                        id_solicitante: true,
                        nombre: true,
                        rut: true,
                        email: true,
                    },
                },
            },
            orderBy: { id_equipo: "asc" },
        });
        return res.json({
            total: equipos.length,
            items: equipos,
        });
    }
    catch (err) {
        console.error("getEquiposByEmpresa error:", err);
        return res.status(500).json({
            error: "Error al obtener equipos por empresa",
        });
    }
}
// POST /api/equipos/reassign
const reassignEquiposSchema = z.object({
    equipos: z.array(z.object({
        serial: z.string().trim().min(1),
        idSolicitante: z.coerce.number().int().positive(),
    })).min(1),
});
// Reasigna múltiples equipos a nuevos solicitantes por serial
export async function reassignEquipos(req, res) {
    try {
        const { equipos } = reassignEquiposSchema.parse(req.body);
        const updated = [];
        const errors = [];
        for (const item of equipos) {
            try {
                const equipo = await prisma.equipo.findUnique({
                    where: { serial: item.serial },
                });
                if (!equipo) {
                    errors.push({ serial: item.serial, error: "Equipo no encontrado" });
                    continue;
                }
                const solicitante = await prisma.solicitante.findUnique({
                    where: { id_solicitante: item.idSolicitante },
                });
                if (!solicitante) {
                    errors.push({
                        serial: item.serial,
                        error: `Solicitante ${item.idSolicitante} no existe`,
                    });
                    continue;
                }
                const upd = await prisma.equipo.update({
                    where: { serial: item.serial },
                    data: { idSolicitante: solicitante.id_solicitante },
                });
                updated.push(upd);
            }
            catch (e) {
                errors.push({
                    serial: item.serial,
                    error: e?.message ?? "Error desconocido",
                });
            }
        }
        return res.json({
            ok: true,
            totalReceived: equipos.length,
            totalUpdated: updated.length,
            totalErrors: errors.length,
            updated,
            errors,
        });
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: "Datos inválidos", details: err.flatten() });
        }
        console.error("reassignEquipos error:", err);
        return res.status(500).json({ error: "Error al reasignar equipos" });
    }
}
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function toNumber(value) {
    if (value === null || value === undefined || value === "")
        return null;
    const normalized = String(value)
        .replace(",", ".")
        .replace(/[^\d.-]/g, "");
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
}
function extractDiskTextParts(value) {
    const text = String(value ?? "");
    const totalMatch = text.match(/([\d.,]+)\s*GB\s*total/i);
    const freeMatch = text.match(/([\d.,]+)\s*GB\s*libres/i);
    return {
        totalGb: totalMatch ? toNumber(totalMatch[1]) : null,
        freeGb: freeMatch ? toNumber(freeMatch[1]) : null,
    };
}
function isMinorNumberChange(before, after, threshold = 5) {
    const beforeNumber = toNumber(before);
    const afterNumber = toNumber(after);
    if (beforeNumber === null || afterNumber === null)
        return false;
    return Math.abs(afterNumber - beforeNumber) < threshold;
}
function isMinorDiskTextChange(before, after, thresholdGb = 5) {
    const beforeDisk = extractDiskTextParts(before);
    const afterDisk = extractDiskTextParts(after);
    if (beforeDisk.freeGb === null || afterDisk.freeGb === null) {
        return false;
    }
    const totalChanged = beforeDisk.totalGb !== null &&
        afterDisk.totalGb !== null &&
        Math.abs(beforeDisk.totalGb - afterDisk.totalGb) >= 1;
    if (totalChanged) {
        return false;
    }
    return Math.abs(afterDisk.freeGb - beforeDisk.freeGb) < thresholdGb;
}
function normalizeAuditChanges(value) {
    if (!isPlainObject(value)) {
        return null;
    }
    const normalized = {};
    for (const [field, change] of Object.entries(value)) {
        if (!isPlainObject(change)) {
            continue;
        }
        const tieneBefore = Object.prototype.hasOwnProperty.call(change, "before");
        const tieneAfter = Object.prototype.hasOwnProperty.call(change, "after");
        if (!tieneBefore && !tieneAfter) {
            continue;
        }
        normalized[field] = {
            before: change.before,
            after: change.after,
        };
    }
    return Object.keys(normalized).length > 0
        ? normalized
        : null;
}
function filterEquipoHistoryChanges(value) {
    const changes = normalizeAuditChanges(value);
    if (!changes)
        return null;
    const filtered = {};
    for (const [field, change] of Object.entries(changes)) {
        const normalizedField = field.trim();
        if (JSON.stringify(change.before ?? null) ===
            JSON.stringify(change.after ?? null)) {
            continue;
        }
        if ([
            "updatedAt",
            "lastSeenAt",
            "agenteActivo",
            "estadoAgente",
            // Metadatos del agente (siempre null -> valor): no son cambios del equipo
            "origen",
            "accionAgente",
        ].includes(normalizedField)) {
            continue;
        }
        if (normalizedField === "diskFreeGb" &&
            isMinorNumberChange(change.before, change.after, 5)) {
            continue;
        }
        if (normalizedField === "diskTotalGb" &&
            isMinorNumberChange(change.before, change.after, 1)) {
            continue;
        }
        if (normalizedField === "disco" &&
            isMinorDiskTextChange(change.before, change.after, 5)) {
            continue;
        }
        filtered[field] = change;
    }
    return filtered;
}
/* ================== HISTORIAL POR EQUIPO ================== */
// GET /api/equipos/:id/historial
export async function getEquipoHistorial(req, res) {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: "ID inválido" });
        }
        const user = req.user;
        const equipo = await prisma.equipo.findFirst({
            where: {
                id_equipo: id,
                ...(user?.rol === "CLIENTE"
                    ? {
                        OR: [
                            { empresaId: user.empresaId },
                            {
                                solicitante: {
                                    is: {
                                        empresaId: user.empresaId,
                                    },
                                },
                            },
                        ],
                    }
                    : {}),
            },
            select: {
                id_equipo: true,
                empresaId: true,
                createdAt: true,
                serial: true,
                marca: true,
                modelo: true,
            },
        });
        if (!equipo) {
            return res.status(404).json({ error: "Equipo no encontrado" });
        }
        const detalle = await prisma.detalleEquipo.findUnique({
            where: { idEquipo: id },
            select: { id: true },
        });
        const [logsEquipo, logsDetalle, eventosAgente] = await Promise.all([
            prisma.auditLog.findMany({
                where: {
                    entity: "Equipo",
                    entityId: String(id),
                    ...(user?.rol === "CLIENTE" ? { empresaId: user.empresaId } : {}),
                },
                include: {
                    actor: {
                        select: {
                            id_tecnico: true,
                            nombre: true,
                            email: true,
                        },
                    },
                },
            }),
            detalle
                ? prisma.auditLog.findMany({
                    where: {
                        entity: "DetalleEquipo",
                        entityId: String(detalle.id),
                        ...(user?.rol === "CLIENTE" ? { empresaId: user.empresaId } : {}),
                    },
                    include: {
                        actor: {
                            select: {
                                id_tecnico: true,
                                nombre: true,
                                email: true,
                            },
                        },
                    },
                })
                : Promise.resolve([]),
            prisma.equipoAgenteEvento.findMany({
                where: {
                    equipoId: id,
                    tipo: {
                        in: ["INVENTORY_CREATED", "REVISION_SOLICITANTE", "HOSTNAME_RENOMBRADO", "AGENTE_DESINSTALADO"],
                    },
                },
                orderBy: {
                    createdAt: "desc",
                },
                take: 100,
            })
        ]);
        const auditItems = [...logsEquipo, ...logsDetalle]
            .map((log) => {
            if (log.action !== AuditAction.UPDATE) {
                return {
                    ...log,
                    origenHistorial: "AUDIT_LOG",
                    ocultarHistorial: false,
                };
            }
            const normalizedChanges = normalizeAuditChanges(log.changes);
            /*
              JSON contextual del agente:
              no tiene estructura before/after.
              Se conserva sin filtrarlo.
            */
            if (!normalizedChanges) {
                return {
                    ...log,
                    origenHistorial: "AUDIT_LOG",
                    ocultarHistorial: false,
                };
            }
            const filteredChanges = filterEquipoHistoryChanges(log.changes);
            const ocultarHistorial = !filteredChanges ||
                Object.keys(filteredChanges).length === 0;
            return {
                ...log,
                changes: filteredChanges ?? {},
                origenHistorial: "AUDIT_LOG",
                ocultarHistorial,
            };
        })
            .filter((log) => !log.ocultarHistorial)
            .map(({ ocultarHistorial, ...log }) => log);
        const existeCreateAudit = auditItems.some((item) => item.entity === "Equipo" &&
            item.action === AuditAction.CREATE);
        const createFallbackItem = !existeCreateAudit
            ? {
                id: `equipo-created-${equipo.id_equipo}`,
                entity: "Equipo",
                entityId: String(equipo.id_equipo),
                action: AuditAction.CREATE,
                actorId: null,
                actor: null,
                empresaId: equipo.empresaId ?? null,
                description: "Equipo creado según la fecha original del registro. No existe una auditoría histórica para identificar al autor ni reconstruir todos sus datos iniciales.",
                changes: {
                    id_equipo: {
                        before: null,
                        after: equipo.id_equipo,
                    },
                    serial: {
                        before: null,
                        after: equipo.serial ?? null,
                    },
                    marca: {
                        before: null,
                        after: equipo.marca ?? null,
                    },
                    modelo: {
                        before: null,
                        after: equipo.modelo ?? null,
                    },
                },
                createdAt: equipo.createdAt,
                updatedAt: equipo.createdAt,
                origenHistorial: "EQUIPO_CREATED_AT",
                esFallback: true,
            }
            : null;
        const agenteItems = eventosAgente.map((ev) => ({
            id: `agent-${ev.id}`,
            entity: "EquipoAgenteEvento",
            entityId: String(ev.equipoId),
            action: ev.tipo === "INVENTORY_CREATED"
                ? "CREATE"
                : ev.tipo === "REVISION_SOLICITANTE"
                    ? "REVIEW"
                    : "UPDATE",
            actorId: null,
            actor: null,
            empresaId: equipo.empresaId ?? null,
            description: ev.mensaje,
            changes: ev.metadata,
            createdAt: ev.createdAt,
            updatedAt: ev.createdAt,
            origenHistorial: "AGENTE_EVENTO",
            tipoEventoAgente: ev.tipo,
        }));
        const merged = [
            ...auditItems,
            ...agenteItems,
            ...(createFallbackItem ? [createFallbackItem] : []),
        ].sort((a, b) => new Date(b.createdAt).getTime() -
            new Date(a.createdAt).getTime());
        return res.json({
            total: merged.length,
            items: merged,
        });
    }
    catch (err) {
        console.error("getEquipoHistorial error:", err);
        return res.status(500).json({
            error: "Error al obtener historial del equipo",
        });
    }
}
/* ================== RECALCULAR AÑO PC EQUIPOS EXISTENTES ================== */
const recalcularAnioPcSchema = z.object({
    empresaId: z.coerce.number().int().positive().optional(),
    /**
     * force false:
     *   recalcula solo equipos sin año o NO_DETERMINADO.
     *
     * force true:
     *   recalcula también los AUTO.
     *
     * Nunca toca MANUAL.
     */
    force: z.coerce.boolean().optional().default(false),
});
export async function recalcularAnioPcEquipos(req, res) {
    try {
        const body = recalcularAnioPcSchema.parse(req.body ?? {});
        const user = req.user;
        const andConditions = [];
        if (user?.rol === "CLIENTE") {
            andConditions.push({
                solicitante: {
                    is: {
                        empresaId: user.empresaId,
                    },
                },
            });
        }
        else if (body.empresaId) {
            andConditions.push({
                solicitante: {
                    is: {
                        empresaId: body.empresaId,
                    },
                },
            });
        }
        if (body.force) {
            andConditions.push({
                OR: [
                    { anioPc: null },
                    { anioPcOrigen: null },
                    { anioPcOrigen: "AUTO" },
                    { anioPcOrigen: "NO_DETERMINADO" },
                ],
            });
        }
        else {
            andConditions.push({
                OR: [
                    { anioPc: null },
                    { anioPcOrigen: null },
                    { anioPcOrigen: "NO_DETERMINADO" },
                ],
            });
        }
        andConditions.push({
            NOT: {
                anioPcOrigen: "MANUAL",
            },
        });
        const where = {
            AND: andConditions,
        };
        const equipos = await prisma.equipo.findMany({
            where,
            select: {
                id_equipo: true,
                serial: true,
                marca: true,
                modelo: true,
                procesador: true,
                anioPc: true,
                anioPcOrigen: true,
            },
            orderBy: {
                id_equipo: "asc",
            },
        });
        let actualizados = 0;
        let noDeterminados = 0;
        let sinCambios = 0;
        const resultados = [];
        for (const equipo of equipos) {
            const calculo = calcularAnioPcDesdeSerial(equipo.serial, equipo.marca, equipo.modelo, equipo.procesador);
            const anioPcNuevo = calculo.anioPc;
            const anioPcOrigenNuevo = calculo.anioPcOrigen;
            const cambio = equipo.anioPc !== anioPcNuevo ||
                equipo.anioPcOrigen !== anioPcOrigenNuevo;
            if (!cambio) {
                sinCambios++;
                resultados.push({
                    id_equipo: equipo.id_equipo,
                    serial: equipo.serial,
                    marca: equipo.marca,
                    anioPcAnterior: equipo.anioPc,
                    anioPcNuevo,
                    anioPcOrigenAnterior: equipo.anioPcOrigen,
                    anioPcOrigenNuevo,
                    actualizado: false,
                });
                continue;
            }
            await prisma.equipo.update({
                where: {
                    id_equipo: equipo.id_equipo,
                },
                data: {
                    anioPc: anioPcNuevo,
                    anioPcOrigen: anioPcOrigenNuevo,
                },
            });
            if (anioPcNuevo) {
                actualizados++;
            }
            else {
                noDeterminados++;
            }
            resultados.push({
                id_equipo: equipo.id_equipo,
                serial: equipo.serial,
                marca: equipo.marca,
                anioPcAnterior: equipo.anioPc,
                anioPcNuevo,
                anioPcOrigenAnterior: equipo.anioPcOrigen,
                anioPcOrigenNuevo,
                actualizado: true,
            });
        }
        clearCache();
        return res.json({
            ok: true,
            totalProcesados: equipos.length,
            actualizados,
            noDeterminados,
            sinCambios,
            resultados,
        });
    }
    catch (err) {
        console.error("recalcularAnioPcEquipos error:", err);
        if (err instanceof z.ZodError) {
            return res.status(400).json({
                error: "Datos inválidos",
                details: err.flatten(),
            });
        }
        return res.status(500).json({
            error: "Error al recalcular año PC de equipos existentes",
        });
    }
}
//# sourceMappingURL=equipos.controller.js.map