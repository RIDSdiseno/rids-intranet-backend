// src/service/correos-masivos/correos-masivos-programados.service.ts

/* =========================================================
   CORREOS MASIVOS PROGRAMADOS (una sola vez, fecha y hora)

   - Se guardan en CorreoMasivoProgramado y un cron (cada minuto) envía
     los vencidos con la MISMA función que el envío inmediato
     (iniciarEnvioMasivo: firma de Soporte RIDS, registro y adjuntos).
   - Destinatarios "según lo elegido", resueltos AL ENVIAR:
       · empresaIds: todos sus solicitantes activos de ese momento,
         menos excluidosIds (los desmarcados a mano al programar);
       · solicitanteIds: personas sueltas de otras empresas;
       · tecnicoIds: técnicos RIDS.
   - Si usa plantilla, se toma la plantilla vigente al enviar.
   - Toma atómica (PROGRAMADO → ENVIANDO en un solo UPDATE SQL): nunca se
     envía dos veces aunque haya dos procesos (p. ej. backend local).
   ========================================================= */

import {
    EstadoCorreoProgramado,
    Prisma,
} from "@prisma/client";

import {
    prisma,
} from "../../lib/prisma.js";

import {
    getMailerJob,
} from "./correos-masivos-job.service.js";

import {
    iniciarEnvioMasivo,
    type MailAttachment,
} from "./correos-masivos.service.js";

/* =========================================================
   ERRORES Y CONSTANTES
   ========================================================= */

export class ErrorCorreoProgramado extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = "ErrorCorreoProgramado";
        this.status = status;
    }
}

const LOG = "[CORREOS PROGRAMADOS]";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Mismas empresas que excluye la pantalla de correos masivos. */
const EMPRESAS_EXCLUIDAS = /infinet|vprime|v\.?prime|t[-\s]?sales/i;

/** Margen mínimo al programar o editar. */
const MINUTOS_MINIMOS = 2;

/** Máximo un año hacia adelante. */
const DIAS_MAXIMOS = 366;

/** Tamaño máximo de los adjuntos guardados (base64 incluido). */
const MAX_BYTES_ADJUNTOS = 20 * 1024 * 1024;

/** Espera máxima del job en memoria para registrar el resultado. */
const ESPERA_MAXIMA_MS = 60 * 60 * 1000;

/** Un ENVIANDO más viejo que esto se considera interrumpido (reinicio). */
const MINUTOS_INTERRUPCION = 90;

/* =========================================================
   TIPOS DE ENTRADA
   ========================================================= */

export type UsuarioProgramador = {
    id?: number | string;
    email?: string | null;
};

export type ContenidoEditor = {
    contentMode: "EDITOR" | "PLANTILLA";
    content?: string;
    sendMode?: "html" | "plain";
};

export type CorreoProgramadoInput = {
    asunto: string;
    bodyHtml?: string | null;
    plantillaId?: number | null;
    adjuntos?: MailAttachment[];
    editor?: ContenidoEditor | null;
    empresaIds?: number[];
    excluidosIds?: number[];
    solicitanteIds?: number[];
    tecnicoIds?: number[];
    programadoPara: string;
};

/* =========================================================
   VALIDACIÓN
   ========================================================= */

function listaIds(valor: unknown, nombre: string): number[] {
    if (valor === undefined || valor === null) {
        return [];
    }

    if (!Array.isArray(valor)) {
        throw new ErrorCorreoProgramado(400, `${nombre} debe ser una lista.`);
    }

    const ids = valor.map((v) => Number(v));

    if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
        throw new ErrorCorreoProgramado(400, `${nombre} contiene ids inválidos.`);
    }

    return [...new Set(ids)];
}

function validarFecha(valor: unknown): Date {
    const fecha = new Date(String(valor ?? ""));

    if (Number.isNaN(fecha.getTime())) {
        throw new ErrorCorreoProgramado(400, "Fecha y hora inválidas.");
    }

    const ahora = Date.now();

    if (fecha.getTime() < ahora + MINUTOS_MINIMOS * 60_000) {
        throw new ErrorCorreoProgramado(400, `La fecha debe ser al menos ${MINUTOS_MINIMOS} minutos en el futuro.`);
    }

    if (fecha.getTime() > ahora + DIAS_MAXIMOS * 86_400_000) {
        throw new ErrorCorreoProgramado(400, "La fecha no puede ser a más de un año.");
    }

    return fecha;
}

function validarAdjuntos(valor: unknown): MailAttachment[] {
    if (valor === undefined || valor === null) {
        return [];
    }

    if (!Array.isArray(valor)) {
        throw new ErrorCorreoProgramado(400, "adjuntos debe ser una lista.");
    }

    let total = 0;

    const adjuntos = valor.map((a): MailAttachment => {
        const item = (a ?? {}) as Record<string, unknown>;
        const name = String(item.name ?? "").trim();
        const contentType = String(item.contentType ?? "application/octet-stream");
        const contentBytes = String(item.contentBytes ?? "");

        if (!name || !contentBytes) {
            throw new ErrorCorreoProgramado(400, "Hay un adjunto sin nombre o sin contenido.");
        }

        total += contentBytes.length;

        return {
            name,
            contentType,
            contentBytes,
            ...(typeof item.size === "number" ? { size: item.size } : {}),
        };
    });

    if (total > MAX_BYTES_ADJUNTOS) {
        throw new ErrorCorreoProgramado(400, "Los adjuntos superan el máximo permitido para un envío programado (20 MB).");
    }

    return adjuntos;
}

function validarEditor(valor: unknown): ContenidoEditor | null {
    if (!valor || typeof valor !== "object") {
        return null;
    }

    const v = valor as Record<string, unknown>;
    const contentMode = v.contentMode === "PLANTILLA" ? "PLANTILLA" : "EDITOR";
    const sendMode = v.sendMode === "plain" ? "plain" : "html";

    return {
        contentMode,
        sendMode,
        ...(typeof v.content === "string" ? { content: v.content } : {}),
    };
}

type DatosValidados = {
    asunto: string;
    bodyHtml: string | null;
    plantillaId: number | null;
    adjuntos: Prisma.InputJsonValue;
    editor: Prisma.InputJsonValue | typeof Prisma.DbNull;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
};

async function validarEntrada(entrada: CorreoProgramadoInput): Promise<DatosValidados> {
    const asunto = String(entrada.asunto ?? "").trim();

    if (!asunto) {
        throw new ErrorCorreoProgramado(400, "El asunto es obligatorio.");
    }

    const plantillaId =
        entrada.plantillaId === undefined || entrada.plantillaId === null || String(entrada.plantillaId) === ""
            ? null
            : Number(entrada.plantillaId);

    if (plantillaId !== null && (!Number.isInteger(plantillaId) || plantillaId <= 0)) {
        throw new ErrorCorreoProgramado(400, "plantillaId inválido.");
    }

    const bodyHtml = typeof entrada.bodyHtml === "string" ? entrada.bodyHtml.trim() : "";

    if (plantillaId === null && !bodyHtml) {
        throw new ErrorCorreoProgramado(400, "El correo debe tener contenido o una plantilla.");
    }

    if (plantillaId !== null) {
        const plantilla = await prisma.plantillaCorreo.findUnique({
            where: { id: plantillaId },
            select: { activo: true },
        });

        if (!plantilla || !plantilla.activo) {
            throw new ErrorCorreoProgramado(400, "La plantilla no existe o está inactiva.");
        }
    }

    const empresaIds = listaIds(entrada.empresaIds, "empresaIds");
    const excluidosIds = listaIds(entrada.excluidosIds, "excluidosIds");
    const solicitanteIds = listaIds(entrada.solicitanteIds, "solicitanteIds");
    const tecnicoIds = listaIds(entrada.tecnicoIds, "tecnicoIds");

    if (empresaIds.length === 0 && solicitanteIds.length === 0 && tecnicoIds.length === 0) {
        throw new ErrorCorreoProgramado(400, "Selecciona al menos una empresa o un destinatario.");
    }

    const editor = validarEditor(entrada.editor);

    return {
        asunto,
        bodyHtml: plantillaId === null ? bodyHtml : null,
        plantillaId,
        adjuntos: validarAdjuntos(entrada.adjuntos) as unknown as Prisma.InputJsonValue,
        editor: editor ? (editor as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        empresaIds,
        excluidosIds,
        solicitanteIds,
        tecnicoIds,
        programadoPara: validarFecha(entrada.programadoPara),
    };
}

function idUsuario(usuario: UsuarioProgramador | undefined): number | null {
    const id = Number(usuario?.id);
    return Number.isInteger(id) && id > 0 ? id : null;
}

/** Nombre del técnico para mostrar quién programó o editó. */
async function nombreUsuario(usuario: UsuarioProgramador | undefined): Promise<string | null> {
    const id = idUsuario(usuario);

    if (id !== null) {
        const tecnico = await prisma.tecnico.findUnique({
            where: { id_tecnico: id },
            select: { nombre: true },
        });

        if (tecnico?.nombre) {
            return tecnico.nombre;
        }
    }

    return usuario?.email ?? null;
}

/* =========================================================
   DESTINATARIOS (resueltos al momento de enviar)
   ========================================================= */

export type DestinatarioResuelto = {
    id: number;
    nombre: string;
    email: string;
};

export async function resolverDestinatarios(datos: {
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
}): Promise<DestinatarioResuelto[]> {
    const condiciones: Prisma.SolicitanteWhereInput[] = [];

    if (datos.empresaIds.length > 0) {
        condiciones.push({
            empresaId: { in: datos.empresaIds },
            ...(datos.excluidosIds.length > 0
                ? { id_solicitante: { notIn: datos.excluidosIds } }
                : {}),
        });
    }

    if (datos.solicitanteIds.length > 0) {
        condiciones.push({
            id_solicitante: { in: datos.solicitanteIds },
        });
    }

    const solicitantes =
        condiciones.length === 0
            ? []
            : await prisma.solicitante.findMany({
                where: {
                    isActive: true,
                    deletedAt: null,
                    empresa: { is: { isActive: true } },
                    OR: condiciones,
                },
                select: {
                    id_solicitante: true,
                    nombre: true,
                    email: true,
                    empresa: { select: { nombre: true } },
                },
                orderBy: [{ empresa: { nombre: "asc" } }, { nombre: "asc" }],
            });

    const tecnicos =
        datos.tecnicoIds.length === 0
            ? []
            : await prisma.tecnico.findMany({
                where: { id_tecnico: { in: datos.tecnicoIds } },
                select: { id_tecnico: true, nombre: true, email: true },
            });

    const vistos = new Set<string>();
    const salida: DestinatarioResuelto[] = [];

    const agregar = (id: number, nombre: string, email: string | null) => {
        const correo = (email ?? "").trim();
        const clave = correo.toLowerCase();

        if (!EMAIL_RE.test(correo) || vistos.has(clave)) {
            return;
        }

        vistos.add(clave);
        salida.push({ id, nombre, email: correo });
    };

    for (const s of solicitantes) {
        if (!s.nombre?.trim() || EMPRESAS_EXCLUIDAS.test(s.empresa?.nombre ?? "")) {
            continue;
        }

        agregar(s.id_solicitante, s.nombre, s.email);
    }

    for (const t of tecnicos) {
        /* Ids negativos: misma convención que la pantalla para técnicos */
        agregar(-t.id_tecnico, t.nombre, t.email);
    }

    return salida;
}

/* =========================================================
   BLOQUEO DE LA FILA

   prisma.updateMany no es atómico entre procesos (lee y luego actualiza),
   así que la toma y los cambios de estado usan SQL con bloqueo de fila.
   ========================================================= */

/* El cliente de lib/prisma usa $extends: su tx no es Prisma.TransactionClient */
type TxProgramados = Pick<typeof prisma, "correoMasivoProgramado">;

async function conFilaProgramada<T>(
    id: number,
    mensaje409: string,
    accion: (tx: TxProgramados) => Promise<T>,
): Promise<T> {
    return prisma.$transaction(async (tx) => {
        const filas = await tx.$queryRaw<Array<{ id: number }>>`
            SELECT "id" FROM "CorreoMasivoProgramado"
            WHERE "id" = ${id} AND "estado"::text = 'PROGRAMADO'
            FOR UPDATE
        `;

        if (filas.length === 0) {
            const existe = await tx.correoMasivoProgramado.count({ where: { id } });
            throw new ErrorCorreoProgramado(existe ? 409 : 404, existe ? mensaje409 : "No se encontró el envío programado.");
        }

        return accion(tx);
    });
}

/* =========================================================
   CRUD
   ========================================================= */

const SELECT_LISTA = {
    id: true,
    asunto: true,
    plantillaId: true,
    empresaIds: true,
    excluidosIds: true,
    solicitanteIds: true,
    tecnicoIds: true,
    programadoPara: true,
    estado: true,
    creadoPorId: true,
    creadoPorNombre: true,
    actualizadoPorNombre: true,
    jobId: true,
    destinatariosTotal: true,
    enviados: true,
    fallidos: true,
    error: true,
    iniciadoAt: true,
    finalizadoAt: true,
    canceladoAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.CorreoMasivoProgramadoSelect;

function resumenAdjuntos(adjuntos: Prisma.JsonValue | null) {
    if (!Array.isArray(adjuntos)) {
        return [];
    }

    return adjuntos.map((a) => {
        const item = (a ?? {}) as Record<string, unknown>;
        return {
            name: String(item.name ?? ""),
            size: typeof item.size === "number" ? item.size : null,
        };
    });
}

export async function crearCorreoProgramado(entrada: CorreoProgramadoInput, usuario: UsuarioProgramador | undefined) {
    const datos = await validarEntrada(entrada);

    return prisma.correoMasivoProgramado.create({
        data: {
            ...datos,
            estado: EstadoCorreoProgramado.PROGRAMADO,
            creadoPorId: idUsuario(usuario),
            creadoPorNombre: await nombreUsuario(usuario),
        },
        select: SELECT_LISTA,
    });
}


/** Fila liviana para la lista (adjuntos solo con nombre y tamaño). */
async function obtenerFilaLista(id: number) {
    const fila = await prisma.correoMasivoProgramado.findUnique({
        where: { id },
        select: { ...SELECT_LISTA, adjuntos: true },
    });

    if (!fila) {
        throw new ErrorCorreoProgramado(404, "No se encontró el envío programado.");
    }

    const { adjuntos, ...resto } = fila;
    return { ...resto, adjuntos: resumenAdjuntos(adjuntos) };
}

export async function listarCorreosProgramados(filtros: { estado?: string | undefined }) {
    const estados = Object.values(EstadoCorreoProgramado) as string[];
    const estado = filtros.estado && estados.includes(filtros.estado)
        ? (filtros.estado as EstadoCorreoProgramado)
        : undefined;

    const filas = await prisma.correoMasivoProgramado.findMany({
        where: estado ? { estado } : {},
        orderBy: [{ programadoPara: "desc" }, { id: "desc" }],
        take: 200,
        select: { ...SELECT_LISTA, adjuntos: true },
    });

    return filas.map(({ adjuntos, ...fila }) => ({
        ...fila,
        adjuntos: resumenAdjuntos(adjuntos),
    }));
}

export async function obtenerCorreoProgramado(id: number) {
    const fila = await prisma.correoMasivoProgramado.findUnique({
        where: { id },
        select: { ...SELECT_LISTA, bodyHtml: true, adjuntos: true, editor: true },
    });

    if (!fila) {
        throw new ErrorCorreoProgramado(404, "No se encontró el envío programado.");
    }

    return fila;
}

export async function actualizarCorreoProgramado(
    id: number,
    entrada: CorreoProgramadoInput,
    usuario: UsuarioProgramador | undefined,
) {
    const datos = await validarEntrada(entrada);
    const actualizadoPorNombre = await nombreUsuario(usuario);

    await conFilaProgramada(id, "Solo se puede editar un envío que sigue programado.", (tx) =>
        tx.correoMasivoProgramado.update({
            where: { id },
            data: {
                ...datos,
                actualizadoPorId: idUsuario(usuario),
                actualizadoPorNombre,
            },
        }),
    );

    return obtenerCorreoProgramado(id);
}

export async function cancelarCorreoProgramado(id: number, usuario: UsuarioProgramador | undefined) {
    const actualizadoPorNombre = await nombreUsuario(usuario);

    await conFilaProgramada(id, "Solo se puede cancelar un envío que sigue programado.", (tx) =>
        tx.correoMasivoProgramado.update({
            where: { id },
            data: {
                estado: EstadoCorreoProgramado.CANCELADO,
                canceladoAt: new Date(),
                actualizadoPorId: idUsuario(usuario),
                actualizadoPorNombre,
            },
        }),
    );

    return obtenerCorreoProgramado(id);
}


/**
 * Lo envía de inmediato. Devuelve la fila de la lista (ENVIANDO, o ERROR si
 * no había destinatarios); el avance se consulta con el jobId.
 */
export async function enviarAhoraCorreoProgramado(id: number, usuario: UsuarioProgramador | undefined) {
    const actualizadoPorNombre = await nombreUsuario(usuario);

    await conFilaProgramada(id, "Solo se puede enviar ahora un envío que sigue programado.", (tx) =>
        tx.correoMasivoProgramado.update({
            where: { id },
            data: {
                programadoPara: new Date(),
                actualizadoPorId: idUsuario(usuario),
                actualizadoPorNombre,
            },
        }),
    );

    /*
     * inmediato: no compara programadoPara con la hora de la base. Si el reloj
     * del servidor va adelantado respecto de Postgres, la condición de fecha
     * fallaba y el envío quedaba esperando al cron.
     */
    if (!(await ejecutarCorreoProgramado(id, { inmediato: true }))) {
        throw new ErrorCorreoProgramado(409, "El envío ya lo está procesando otro proceso.");
    }

    return obtenerFilaLista(id);
}

/* =========================================================
   EJECUCIÓN
   ========================================================= */

function esperarJob(jobId: string): Promise<{ enviados: number; fallidos: number } | null> {
    const inicio = Date.now();

    return new Promise((resolve) => {
        const revisar = () => {
            const job = getMailerJob(jobId);

            if (!job) {
                resolve(null);
                return;
            }

            if (job.status === "done") {
                resolve({ enviados: job.successes.length, fallidos: job.failures.length });
                return;
            }

            if (Date.now() - inicio > ESPERA_MAXIMA_MS) {
                resolve(null);
                return;
            }

            setTimeout(revisar, 2000);
        };

        revisar();
    });
}

/**
 * Toma el envío (PROGRAMADO y vencido → ENVIANDO) y lo despacha.
 * Devuelve false si otro proceso ya lo tomó o no estaba vencido.
 */
export async function ejecutarCorreoProgramado(
    id: number,
    opciones: { inmediato?: boolean } = {},
): Promise<boolean> {
    /* El cron solo toma los vencidos según la hora de la base; "Enviar ahora", sin condición de fecha */
    const condicionFecha = opciones.inmediato
        ? Prisma.empty
        : Prisma.sql`AND "programadoPara" <= (NOW() AT TIME ZONE 'UTC')`;

    /* Toma atómica: un solo UPDATE con condición; el segundo proceso ve 0 filas */
    const tomado = await prisma.$queryRaw<Array<{ id: number }>>`
        UPDATE "CorreoMasivoProgramado"
        SET "estado" = 'ENVIANDO',
            "iniciadoAt" = (NOW() AT TIME ZONE 'UTC'),
            "error" = NULL,
            "updatedAt" = (NOW() AT TIME ZONE 'UTC')
        WHERE "id" = ${id}
          AND "estado"::text = 'PROGRAMADO'
          ${condicionFecha}
        RETURNING "id"
    `;

    if (tomado.length === 0) {
        return false;
    }

    const envio = await prisma.correoMasivoProgramado.findUniqueOrThrow({ where: { id } });

    try {
        const destinatarios = await resolverDestinatarios(envio);

        if (destinatarios.length === 0) {
            throw new Error("No hay destinatarios activos con correo válido al momento de enviar.");
        }

        const adjuntos = (Array.isArray(envio.adjuntos) ? envio.adjuntos : []) as unknown as MailAttachment[];

        const resultado = await iniciarEnvioMasivo({
            targets: destinatarios,
            subject: envio.asunto,
            attachments: adjuntos,
            ...(envio.plantillaId !== null
                ? { plantillaId: envio.plantillaId }
                : { bodyHtml: envio.bodyHtml ?? "" }),
            ...(envio.creadoPorId !== null ? { user: { id: envio.creadoPorId } } : {}),
        });

        await prisma.correoMasivoProgramado.update({
            where: { id },
            data: {
                jobId: resultado.jobId,
                destinatariosTotal: resultado.queuedCount,
            },
        });

        console.log(`${LOG} #${id} iniciado: ${resultado.queuedCount} destinatarios (job ${resultado.jobId}).`);

        /* El resultado se registra cuando termina el job (sin bloquear el cron) */
        void esperarJob(resultado.jobId).then(async (fin) => {
            await prisma.correoMasivoProgramado.update({
                where: { id },
                data: {
                    estado: EstadoCorreoProgramado.ENVIADO,
                    finalizadoAt: new Date(),
                    ...(fin ? { enviados: fin.enviados, fallidos: fin.fallidos } : {}),
                },
            });

            console.log(`${LOG} #${id} terminado: ${fin ? `${fin.enviados} ok, ${fin.fallidos} con error` : "sin datos del job"}.`);
        }).catch((error: unknown) => {
            console.error(`${LOG} #${id} no se pudo registrar el resultado:`, error);
        });
    } catch (error) {
        const mensaje = error instanceof Error ? error.message : String(error);

        await prisma.correoMasivoProgramado.update({
            where: { id },
            data: {
                estado: EstadoCorreoProgramado.ERROR,
                error: mensaje.slice(0, 1000),
                finalizadoAt: new Date(),
            },
        });

        console.error(`${LOG} #${id} error: ${mensaje}`);
    }

    return true;
}

/** Llamado por el cron: procesa los vencidos y marca los interrumpidos. */
export async function procesarCorreosProgramados(): Promise<{ procesados: number; interrumpidos: number }> {
    /* Un reinicio a mitad de envío deja ENVIANDO sin job: se marca ERROR (no se reenvía para no duplicar) */
    const interrumpidos = await prisma.correoMasivoProgramado.updateMany({
        where: {
            estado: EstadoCorreoProgramado.ENVIANDO,
            iniciadoAt: { lt: new Date(Date.now() - MINUTOS_INTERRUPCION * 60_000) },
        },
        data: {
            estado: EstadoCorreoProgramado.ERROR,
            error: "Envío interrumpido (reinicio del servidor). Revisa el registro de envíos antes de reprogramar.",
            finalizadoAt: new Date(),
        },
    });

    const vencidos = await prisma.correoMasivoProgramado.findMany({
        where: {
            estado: EstadoCorreoProgramado.PROGRAMADO,
            programadoPara: { lte: new Date() },
        },
        orderBy: { programadoPara: "asc" },
        select: { id: true },
        take: 20,
    });

    let procesados = 0;

    for (const { id } of vencidos) {
        if (await ejecutarCorreoProgramado(id)) {
            procesados++;
        }
    }

    return { procesados, interrumpidos: interrumpidos.count };
}