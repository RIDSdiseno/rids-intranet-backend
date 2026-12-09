// src/service/ia/ticket-ia.service.ts
// IA en tickets (Fase 1):
//   - Resumen del ticket: línea corta (Ticket.aiSummary) + detalle por secciones (Ticket.aiSummaryDetalle):
//     problema, datos clave, lo que se ha hecho, pendiente y adjuntos. Al crearse y con cada respuesta del cliente.
//     Considera el texto de los documentos adjuntos (PDF, Word, Excel, TXT) y el estado del ticket en el CRM.
//   - «¿Es un ticket real?»: solo al crearse por correo; si no lo parece, se marca
//     (aiNoTicket = true + tipo + motivo). El ticket se crea igual; lo decide el técnico.
// Se engancha a los eventos del bus («ticket.created», «ticket.customer_replied»), así que
// graph-reader no cambia. Si la IA falla, el ticket queda como está.

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { bus } from "../../lib/events.js";
import { anonimizarTexto, configIa, iaJson, quitarHistorialCorreo } from "./ia-cliente.service.js";
import { adjuntosParaIa, type AdjuntoTicket } from "./ticket-adjuntos-texto.service.js";
import { buscarTicketsParecidos } from "./tickets-parecidos.service.js";

/** Espera antes de analizar: junta ráfagas (varios correos seguidos del mismo hilo). */
const ESPERA_MS = 15_000;
const MAX_MENSAJES = 12;
const MAX_CHARS_MENSAJE = 2_500;
const MAX_CHARS_HILO = 12_000;

export const TIPOS_NO_TICKET = [
    "RESPUESTA_AUTOMATICA",
    "BOLETIN_PUBLICIDAD",
    "NOTIFICACION_SISTEMA",
    "AGRADECIMIENTO_CIERRE",
    "SPAM",
    "OTRO",
] as const;

/** Detalle del resumen (Ticket.aiSummaryDetalle). */
export type DetalleResumenTicket = {
    problema: string;
    datosClave: string[];
    acciones: string[];
    pendiente: string;
    adjuntos: string[];
    /** Qué se hizo en tickets parecidos ya cerrados (solo los que tratan del mismo problema). */
    solucionesAnteriores: Array<{ ticketId: number; solucion: string }>;
    /** Qué probar, solo si lo respaldan esos tickets. Vacío si no. */
    posibleSolucion: string;
    /** Tickets parecidos que se le pasaron a la IA (0 = no se encontró ninguno). */
    ticketsRevisados?: number;
};

/** Tickets parecidos que se le pasan a la IA, y largo de cada respuesta. */
const MAX_TICKETS_PARECIDOS = 4;
const MAX_CHARS_RESPUESTA_PARECIDO = 900;

export type ResultadoTicketIa = {
    aiSummary: string | null;
    aiSummaryAt: Date | null;
    aiSummaryDetalle: unknown;
    aiNoTicket: boolean | null;
    aiNoTicketTipo: string | null;
    aiNoTicketMotivo: string | null;
};

/* =========================================================
   HILO → TEXTO PARA LA IA
========================================================= */

function fecha(d: Date) {
    return d.toLocaleString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export async function cargarHiloTicket(ticketId: number) {
    const ticket = await prisma.ticket.findFirst({
        where: { id: ticketId, deletedAt: null },
        select: {
            id: true,
            subject: true,
            status: true,
            priority: true,
            channel: true,
            assignee: { select: { nombre: true } },
            empresa: { select: { nombre: true } },
            requester: { select: { nombre: true } },
            messages: {
                where: { isInternal: false },
                orderBy: { createdAt: "desc" },
                take: MAX_MENSAJES,
                select: {
                    direction: true,
                    bodyText: true,
                    bodyHtml: true,
                    createdAt: true,
                    attachments: {
                        select: { id: true, filename: true, mimeType: true, bytes: true, url: true, storagePath: true, isInline: true },
                    },
                },
            },
        },
    });

    if (!ticket) return null;

    const quitarHtml = (html: string) =>
        html
            .replace(/<style[\s\S]*?<\/style>/gi, " ")
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/p>/gi, "\n")
            .replace(/<[^>]+>/g, " ")
            .replace(/&nbsp;/g, " ")
            .replace(/[ \t]+/g, " ");

    // Del más nuevo al más antiguo, hasta el tope de caracteres; luego se ordena cronológicamente.
    const bloques: string[] = [];
    let total = 0;

    for (const m of ticket.messages) {
        const cuerpo = anonimizarTexto(quitarHistorialCorreo(m.bodyText || quitarHtml(m.bodyHtml ?? ""))).slice(0, MAX_CHARS_MENSAJE);
        if (!cuerpo) continue;

        const quien = m.direction === "INBOUND" ? "Cliente" : "Soporte RIDS";
        const bloque = `[${quien} · ${fecha(m.createdAt)}]\n${cuerpo}`;

        if (total + bloque.length > MAX_CHARS_HILO && bloques.length > 0) break;
        bloques.push(bloque);
        total += bloque.length;
    }

    // Adjuntos de los mensajes incluidos, del más antiguo al más nuevo.
    const adjuntos: AdjuntoTicket[] = [...ticket.messages].reverse().flatMap((m) => m.attachments);

    return {
        ticket,
        hilo: bloques.reverse().join("\n\n"),
        adjuntos: await adjuntosParaIa(adjuntos),
    };
}

/* =========================================================
   ANÁLISIS
========================================================= */

const ESTADO_TICKET: Record<string, string> = {
    NEW: "Nuevo",
    OPEN: "Abierto (soporte trabajando)",
    PENDING: "Pendiente (esperando respuesta del cliente)",
    ON_HOLD: "En espera",
    RESOLVED: "Resuelto",
    CLOSED: "Cerrado",
};

/** «Posible solución» que en realidad no propone nada. */
const RE_SIN_SOLUCION = /^(no aplica|n\/a|ninguna?\b|no hay|no corresponde|no se requiere|sin solución)/i;

/** Recorta textos y listas antes de guardar (lo que devuelve la IA no se guarda sin límites). */
function limpiarDetalle(d: DetalleResumenTicket, idsParecidos: Set<number> | null): DetalleResumenTicket {
    const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
    const lista = (v: unknown, n: number, max: number) =>
        (Array.isArray(v) ? v : []).map((x) => texto(x, max)).filter(Boolean).slice(0, n);

    /* Solo tickets que realmente se le pasaron (la IA no puede citar otros), sin repetir */
    const vistos = new Set<number>();
    const soluciones = (Array.isArray(d?.solucionesAnteriores) ? d.solucionesAnteriores : [])
        .map((s) => ({ ticketId: Number(s?.ticketId), solucion: texto(s?.solucion, 260) }))
        .filter((s) => (idsParecidos?.has(s.ticketId) ?? false) && s.solucion && !vistos.has(s.ticketId) && vistos.add(s.ticketId))
        .slice(0, MAX_TICKETS_PARECIDOS);

    return {
        problema: texto(d?.problema, 600),
        datosClave: lista(d?.datosClave, 8, 160),
        acciones: lista(d?.acciones, 8, 220),
        pendiente: texto(d?.pendiente, 300),
        adjuntos: lista(d?.adjuntos, 8, 220),
        solucionesAnteriores: soluciones,
        // Sin tickets que la respalden no hay sugerencia
        ...(idsParecidos ? { ticketsRevisados: idsParecidos.size } : {}),
        posibleSolucion:
            soluciones.length && !RE_SIN_SOLUCION.test(texto(d?.posibleSolucion, 500))
                ? texto(d?.posibleSolucion, 500)
                : "",
    };
}

const INSTRUCCIONES_BASE =
    "Eres el asistente de la mesa de ayuda de RIDS, empresa chilena de soporte informático para empresas. " +
    "Lees el hilo de correos de un ticket, el texto de sus adjuntos y su estado en el CRM. Escribe en español de Chile, " +
    "neutro y profesional, para el técnico que lo va a atender. No inventes datos que no estén en el hilo o en los adjuntos. " +
    "Ignora el acuse de recibo automático de soporte («Hemos recibido su solicitud…»), saludos y firmas. " +
    "Incluye los datos concretos que sirven para resolver: sistemas o programas, sedes, números de orden o de documento, " +
    "equipos, mensajes de error, fechas. No escribas nombres, RUT ni datos de salud de pacientes u otras personas que no " +
    "sean el contacto del cliente: di «el paciente» o «la persona». " +
    "Puede venir una lista de tickets parecidos ya cerrados (de otros clientes), con el problema que reportó el solicitante " +
    "y las respuestas que soporte le dio. Compara ese problema con el de este ticket: coincidir en palabras no basta. " +
    "En «solucionesAnteriores» incluye solo los que traten del MISMO problema, con su número y en una frase qué se hizo o " +
    "indicó para resolverlo según esas respuestas; omite los que no correspondan o donde no se ve la solución. " +
    "En «posibleSolucion» propone en 1 a 3 frases qué probar en este ticket, solo si se apoya en esos tickets; si no hay " +
    "tickets que calcen, deja la lista vacía y la cadena vacía. Nunca copies nombres ni datos de esos otros clientes. " +
    "Las soluciones anteriores son para fallas o problemas técnicos: si este ticket es una solicitud de rutina (agendar o " +
    "confirmar una mantención o visita, un trámite, un pedido administrativo), deja ambas vacías. " +
    "Si este ticket ya está cerrado o resuelto, igual lista las soluciones anteriores que calcen (sirven de referencia), " +
    "pero deja «posibleSolucion» vacía. " +
    "Nunca escribas «No aplica» ni expliques por qué no hay solución: deja la cadena vacía.";

const PROPIEDADES_RESUMEN = {
    resumen: {
        type: "string",
        description: "Una frase (máx. 200 caracteres): qué pasa y qué falta.",
    },
    detalle: {
        type: "object",
        additionalProperties: false,
        required: ["problema", "datosClave", "acciones", "pendiente", "adjuntos", "solucionesAnteriores", "posibleSolucion"],
        properties: {
            solucionesAnteriores: {
                type: "array",
                description: "Tickets parecidos que tratan del mismo problema y qué se hizo. Vacío si no hay.",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["ticketId", "solucion"],
                    properties: {
                        ticketId: { type: "integer", description: "Número del ticket parecido (el de [#N])." },
                        solucion: { type: "string", description: "En una frase, qué se hizo o indicó para resolverlo." },
                    },
                },
            },
            posibleSolucion: {
                type: "string",
                description: "Qué probar en este ticket según los anteriores (1 a 3 frases). Cadena vacía si no hay anteriores que calcen.",
            },
            problema: { type: "string", description: "Qué reporta o pide el cliente, en 1 a 3 frases." },
            datosClave: {
                type: "array",
                items: { type: "string" },
                description: "Datos concretos útiles (sistema, sede, N° de orden, equipo, error). Máx. 8, cortos. Vacío si no hay.",
            },
            acciones: {
                type: "array",
                items: { type: "string" },
                description: "Lo que ya se hizo o respondió en el hilo, en orden. Sin el acuse de recibo automático. Vacío si nada.",
            },
            pendiente: { type: "string", description: "Qué falta y quién debe actuar ahora (soporte o cliente)." },
            adjuntos: {
                type: "array",
                items: { type: "string" },
                description: "Por cada adjunto relevante: nombre y qué contiene o para qué sirve. Vacío si no hay.",
            },
        },
    },
} as const;

const ESQUEMA_ANALISIS = {
    name: "analisis_ticket",
    schema: {
        type: "object",
        additionalProperties: false,
        required: ["resumen", "detalle", "esTicket", "tipoNoTicket", "motivo"],
        properties: {
            ...PROPIEDADES_RESUMEN,
            esTicket: {
                type: "boolean",
                description: "true si el primer correo es una solicitud, consulta o problema que soporte debe atender.",
            },
            tipoNoTicket: { type: "string", enum: [...TIPOS_NO_TICKET, "NINGUNO"] },
            motivo: { type: "string", description: "Si esTicket es false, por qué (máx. 160 caracteres). Si es true, cadena vacía." },
        },
    },
};

const ESQUEMA_RESUMEN = {
    name: "resumen_ticket",
    schema: {
        type: "object",
        additionalProperties: false,
        required: ["resumen", "detalle"],
        properties: PROPIEDADES_RESUMEN,
    },
};

/**
 * Genera el resumen y, si se pide, evalúa si el correo que abrió el ticket es un ticket real.
 * Lanza error si la IA no está disponible o falla (quien llama decide).
 */
export async function analizarTicketIA(
    ticketId: number,
    opciones: { evaluarNoTicket: boolean; usuarioId?: number | null },
): Promise<ResultadoTicketIa | null> {
    const datos = await cargarHiloTicket(ticketId);
    if (!datos || !datos.hilo) return null;

    /* Tickets parecidos ya cerrados: para «Soluciones anteriores» y «Posible solución» */
    // Primer mensaje del solicitante entre los cargados (el más antiguo)
    const primerMensajeCliente = [...datos.ticket.messages].reverse().find((m) => m.direction === "INBOUND")?.bodyText ?? "";

    const buscarParecidos = true;

    const parecidos = buscarParecidos
        ? await buscarTicketsParecidos(ticketId, { asunto: datos.ticket.subject, contenido: primerMensajeCliente }, {
            max: MAX_TICKETS_PARECIDOS,
            maxCharsRespuesta: MAX_CHARS_RESPUESTA_PARECIDO,
        }).catch((error) => {
            console.error(`[IA] Tickets parecidos #${ticketId}:`, error instanceof Error ? error.message : error);
            return [];
        })
        : [];

    // De cada uno: lo que pidió el solicitante y las 2 últimas respuestas de soporte (donde suele estar la solución)
    const textoParecidos = parecidos
        .map(
            (p) =>
                `[#${p.id}] asunto «${p.asunto}»\n` +
                (p.problema ? `Problema reportado: ${p.problema}\n` : "") +
                `Respuestas de soporte:\n${p.respuestas.slice(-2).join("\n…\n")}`
        )
        .join("\n\n");
    const idsParecidos = buscarParecidos ? new Set(parecidos.map((p) => p.id)) : null;
    if (buscarParecidos) console.log(
        `[IA] Ticket #${ticketId}: ${parecidos.length} ticket(s) parecido(s)` +
        (parecidos.length ? ` → ${parecidos.map((p) => `#${p.id}`).join(", ")}` : "")
    );

    const contexto =
        `Asunto: ${anonimizarTexto(datos.ticket.subject)}\n` +
        `Empresa cliente: ${datos.ticket.empresa?.nombre ?? "—"}\n` +
        `Estado en el CRM: ${ESTADO_TICKET[String(datos.ticket.status)] ?? datos.ticket.status} · ` +
        `prioridad ${String(datos.ticket.priority ?? "—")} · ` +
        `${datos.ticket.assignee?.nombre ? `asignado a ${datos.ticket.assignee.nombre}` : "sin asignar"}\n\n` +
        `Hilo (del más antiguo al más reciente):\n${datos.hilo}` +
        (datos.adjuntos ? `\n\n${datos.adjuntos}` : "") +
        (textoParecidos
            ? `\n\n---\nTickets parecidos ya cerrados (otros clientes; problema reportado y respuestas de soporte):\n${textoParecidos}`
            : "");

    let resumen: string;
    let detalle: DetalleResumenTicket;
    let evaluacion: { esTicket: boolean; tipoNoTicket: string; motivo: string } | null = null;

    if (opciones.evaluarNoTicket) {
        const r = await iaJson<{ resumen: string; detalle: DetalleResumenTicket; esTicket: boolean; tipoNoTicket: string; motivo: string }>({
            modulo: "TICKET_ANALISIS",
            entidadId: ticketId,
            usuarioId: opciones.usuarioId ?? null,
            temperatura: 0,
            maxTokens: 1500,
            esquema: ESQUEMA_ANALISIS,
            mensajes: [
                {
                    role: "system",
                    content:
                        INSTRUCCIONES_BASE +
                        " Además decides si el correo que abrió el ticket es un ticket real. NO es ticket: respuestas automáticas " +
                        "(fuera de oficina, acuse de recibo), boletines o publicidad, notificaciones de sistemas (entregas, alertas " +
                        "automáticas sin pedido de la persona), un agradecimiento o confirmación que solo cierra algo ya resuelto, o spam. " +
                        "Ante la duda, es ticket.",
                },
                { role: "user", content: contexto },
            ],
        });

        resumen = r.resumen;
        detalle = r.detalle;
        evaluacion = { esTicket: r.esTicket, tipoNoTicket: r.tipoNoTicket, motivo: r.motivo };
    } else {
        const r = await iaJson<{ resumen: string; detalle: DetalleResumenTicket }>({
            modulo: "TICKET_RESUMEN",
            entidadId: ticketId,
            usuarioId: opciones.usuarioId ?? null,
            temperatura: 0,
            maxTokens: 1300,
            esquema: ESQUEMA_RESUMEN,
            mensajes: [
                { role: "system", content: INSTRUCCIONES_BASE },
                { role: "user", content: contexto },
            ],
        });

        resumen = r.resumen;
        detalle = r.detalle;
    }

    const noTicket = evaluacion ? !evaluacion.esTicket : undefined;

    const actualizado = await prisma.ticket.update({
        where: { id: ticketId },
        data: {
            aiSummary: resumen.trim().slice(0, 300),
            aiSummaryAt: new Date(),
            aiSummaryDetalle: limpiarDetalle(detalle, idsParecidos) as unknown as Prisma.InputJsonValue,
            ...(evaluacion
                ? {
                    aiNoTicket: noTicket ?? false,
                    aiNoTicketTipo: noTicket && evaluacion.tipoNoTicket !== "NINGUNO" ? evaluacion.tipoNoTicket : null,
                    aiNoTicketMotivo: noTicket ? evaluacion.motivo.trim().slice(0, 300) || null : null,
                }
                : {}),
        },
        select: { aiSummary: true, aiSummaryAt: true, aiSummaryDetalle: true, aiNoTicket: true, aiNoTicketTipo: true, aiNoTicketMotivo: true },
    });

    // Los detalles abiertos se refrescan con el mismo evento que usan las respuestas.
    bus.emit("ticket.updated", { ticketId });

    return actualizado;
}

/* =========================================================
   EN SEGUNDO PLANO (eventos del bus)
========================================================= */

const pendientes = new Map<number, { timer: NodeJS.Timeout; evaluarNoTicket: boolean }>();

export function programarAnalisisTicketIA(ticketId: number, evaluarNoTicket: boolean) {
    if (!Number.isInteger(ticketId) || ticketId <= 0) return;

    const previo = pendientes.get(ticketId);
    if (previo) clearTimeout(previo.timer);

    const evaluar = evaluarNoTicket || Boolean(previo?.evaluarNoTicket);

    const timer = setTimeout(() => {
        pendientes.delete(ticketId);

        analizarTicketIA(ticketId, { evaluarNoTicket: evaluar }).catch((error) => {
            console.warn(`[IA] Ticket #${ticketId}: no se pudo analizar:`, error instanceof Error ? error.message : error);
        });
    }, ESPERA_MS);

    pendientes.set(ticketId, { timer, evaluarNoTicket: evaluar });
}

let iniciado = false;

/** Se llama una vez al arrancar el servidor (server.ts). */
export function iniciarTicketIA() {
    if (iniciado) return;
    iniciado = true;

    const cfg = configIa();

    if (!cfg.activo || !cfg.apiKey) {
        console.log(`[IA] Tickets: desactivada (${!cfg.activo ? "IA_TICKETS=false" : "sin OPENAI_API_KEY"}).`);
        return;
    }

    bus.on("ticket.created", (payload: any) => {
        const id = Number(payload?.id ?? payload?.ticketId);
        // «¿Es ticket?» solo para los que llegan por correo.
        programarAnalisisTicketIA(id, String(payload?.channel ?? "") === "EMAIL");
    });

    bus.on("ticket.customer_replied", (payload: any) => {
        programarAnalisisTicketIA(Number(payload?.ticketId ?? payload?.id), false);
    });

    console.log(`[IA] Tickets: activa (modelo ${cfg.modelo}, máx. ${cfg.maxDia} llamadas en 24 h).`);
}