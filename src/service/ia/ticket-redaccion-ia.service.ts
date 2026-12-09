// src/service/ia/ticket-redaccion-ia.service.ts
// IA en tickets (Fase 2): asistencia para redactar la respuesta al cliente.
//   SUGERIR       → borrador de respuesta al último mensaje del hilo
//   MEJORAR       → corrige ortografía y redacción del texto del técnico, sin cambiar el contenido
//   INDICACIONES  → redacta el correo a partir de una instrucción corta del técnico
// El texto vuelve al cuadro de respuesta; siempre lo revisa y envía el técnico.
// Tono formal, de usted, con la misma estructura de la plantilla actual.

import { prisma } from "../../lib/prisma.js";
import { anonimizarTexto, iaJson, iaTexto, quitarHistorialCorreo } from "./ia-cliente.service.js";
import { buscarTicketsParecidos } from "./tickets-parecidos.service.js";
import { cargarHiloTicket } from "./ticket-ia.service.js";

export type ModoRedaccion = "SUGERIR" | "MEJORAR" | "INDICACIONES";

export const MAX_CHARS_TEXTO_TECNICO = 8_000;
export const MAX_CHARS_INSTRUCCION = 500;

const INSTRUCCIONES =
    "Redactas correos de la mesa de ayuda de RIDS (soporte informático para empresas, Chile) dirigidos al cliente. " +
    "Tono formal, de usted, en español de Chile, claro y breve. Texto plano: sin markdown, sin asteriscos, sin viñetas con símbolos raros. " +
    "Estructura: saludo «Estimado(a) <nombre del contacto>,», cuerpo en párrafos cortos y cierre «Saludos cordiales,» seguido de «Soporte Técnico» " +
    "(la firma con datos de contacto la agrega el sistema: no la escribas). " +
    "No prometas plazos, visitas, costos ni acciones que no estén en el hilo o en la indicación del técnico. " +
    "No inventes diagnósticos ni soluciones: si falta información, pídela de forma concreta. " +
    "En el hilo algunos datos vienen ocultos como [correo], [rut] o [teléfono]: nunca escribas esos marcadores; " +
    "si necesitas referirte a ellos, usa «su correo», «el RUT indicado», etc. " +
    "Mantén sin cambios los marcadores con forma ⟦X1⟧ (son datos que el sistema vuelve a poner). " +
    "Responde solo con el texto del correo.";

/* =========================================================
   Datos del texto del técnico: se ocultan y se restauran
========================================================= */

function enmascarar(texto: string) {
    const valores: string[] = [];

    const ocultar = (re: RegExp, prefijo: string) => (t: string) =>
        t.replace(re, (valor) => {
            valores.push(valor);
            return `⟦${prefijo}${valores.length}⟧`;
        });

    const enmascarado = [
        ocultar(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "C"),
        ocultar(/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, "R"),
        ocultar(/(?:\+?56\s?)?\b9\s?\d{4}\s?\d{4}\b/g, "T"),
    ].reduce((t, f) => f(t), texto);

    return {
        texto: enmascarado,
        restaurar: (salida: string) =>
            salida.replace(/⟦[CRT](\d+)⟧/g, (marca, n) => valores[Number(n) - 1] ?? marca),
    };
}

/** Quita restos de formato que la IA a veces agrega (```, **negrita**, comillas envolventes). */
function limpiarSalida(texto: string) {
    return texto
        .replace(/^```[a-z]*\n?|```$/gi, "")
        .replace(/\*\*(.+?)\*\*/g, "$1")
        .replace(/^["«](.*)["»]$/s, "$1")
        .replace(/\[(correo|rut|teléfono|telefono)\]/gi, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/* =========================================================
   REDACTAR
========================================================= */

/* =========================================================
   REFERENCIAS: respuestas guardadas y respuestas pasadas
========================================================= */

const MAX_RESPUESTAS_GUARDADAS = 30;
const MAX_CHARS_RESPUESTA_GUARDADA = 700;
const MAX_CHARS_RESPUESTAS_TOTAL = 12_000;
const MAX_EJEMPLOS_PASADOS = 3;
const MAX_CHARS_EJEMPLO = 1_200;

export type RespuestaGuardadaUsada = { id: number; titulo: string };

export type ResultadoRedaccion = {
    texto: string;
    /** Respuesta guardada que la IA usó como base (solo SUGERIR / INDICACIONES). */
    basadaEn: RespuestaGuardadaUsada | null;
};

/** Respuestas guardadas activas (las más usadas primero), recortadas para no inflar la consulta. */
async function respuestasGuardadasParaIa(): Promise<{ texto: string; lista: RespuestaGuardadaUsada[] }> {
    const filas = await prisma.ticketRespuestaPredefinida.findMany({
        where: { activo: true },
        orderBy: [{ usos: "desc" }, { titulo: "asc" }],
        take: MAX_RESPUESTAS_GUARDADAS,
        select: { id: true, titulo: true, categoria: true, texto: true },
    });

    const lista: RespuestaGuardadaUsada[] = [];
    const partes: string[] = [];
    let total = 0;

    for (const r of filas) {
        const cuerpo = anonimizarTexto(r.texto.trim()).slice(0, MAX_CHARS_RESPUESTA_GUARDADA);
        const bloque = `[R${r.id}] ${r.titulo}${r.categoria ? ` (${r.categoria})` : ""}\n${cuerpo}`;
        if (total + bloque.length > MAX_CHARS_RESPUESTAS_TOTAL) break;

        total += bloque.length;
        partes.push(bloque);
        lista.push({ id: r.id, titulo: r.titulo });
    }

    return { texto: partes.join("\n\n"), lista };
}

/** Respuestas de soporte en tickets cerrados con asunto parecido (la primera de cada uno, sin el acuse). */
async function ejemplosRespuestasPasadas(ticketId: number, asunto: string, contenido: string): Promise<string> {
    const parecidos = await buscarTicketsParecidos(ticketId, { asunto, contenido }, {
        max: MAX_EJEMPLOS_PASADOS,
        maxCharsRespuesta: MAX_CHARS_EJEMPLO,
    });

    return parecidos
        .map(
            (p, i) =>
                `Ejemplo ${i + 1} — asunto «${p.asunto}»\n` +
                (p.problema ? `Problema reportado: ${p.problema.slice(0, 300)}\n` : "") +
                `Respuesta de soporte:\n${p.respuestas[0] ?? ""}`
        )
        .join("\n\n");
}

const REGLAS_REFERENCIAS =
    "Puede venir una lista de «respuestas guardadas» del equipo, cada una con su número [RN]. Si una calza con lo que hay que " +
    "responder, úsala como base: mantén su contenido y procedimiento y adáptala al ticket (nombre, detalles del caso). " +
    "No mezcles varias ni la fuerces si no corresponde. Indica su número N en «respuestaGuardada»; si ninguna calza, null. " +
    "También pueden venir respuestas de soporte a tickets parecidos de otros clientes: úsalas solo como referencia de tono y " +
    "de cómo se suele proceder; nunca copies nombres, datos ni compromisos de esos tickets. " +
    "Entrega el correo completo en el campo «texto».";

const ESQUEMA_REDACCION = {
    name: "redaccion_ticket",
    schema: {
        type: "object",
        additionalProperties: false,
        required: ["texto", "respuestaGuardada"],
        properties: {
            texto: { type: "string", description: "Texto completo del correo al cliente." },
            respuestaGuardada: {
                type: ["integer", "null"],
                description: "Número N de la respuesta guardada [RN] usada como base, o null si no se usó ninguna.",
            },
        },
    },
};

/* =========================================================
   REDACTAR
========================================================= */

export async function redactarRespuestaTicketIA(params: {
    ticketId: number;
    modo: ModoRedaccion;
    /** Texto actual del cuadro de respuesta (MEJORAR; opcional en los otros como referencia). */
    texto?: string;
    /** Instrucción corta del técnico (INDICACIONES). */
    instruccion?: string;
    usuarioId?: number | null;
}): Promise<ResultadoRedaccion | null> {
    const datos = await cargarHiloTicket(params.ticketId);
    if (!datos) return null;

    const contacto = datos.ticket.requester?.nombre?.trim() || "";

    const contexto =
        `Asunto: ${anonimizarTexto(datos.ticket.subject)}\n` +
        `Empresa cliente: ${datos.ticket.empresa?.nombre ?? "—"}\n` +
        `Nombre del contacto: ${contacto || "(desconocido: usa «Estimado(a)»)"}\n\n` +
        `Hilo (del más antiguo al más reciente):\n${datos.hilo || "(sin mensajes)"}` +
        (datos.adjuntos ? `\n\n${datos.adjuntos}` : "");

    /* MEJORAR: solo corrige el texto del técnico; no usa referencias */
    if (params.modo === "MEJORAR") {
        const m = enmascarar((params.texto ?? "").slice(0, MAX_CHARS_TEXTO_TECNICO));

        const pedido =
            "Corrige la ortografía, la gramática y la redacción del siguiente borrador del técnico, con tono formal de usted. " +
            "No agregues información, pasos ni compromisos nuevos y no quites contenido; mantén el saludo y el cierre si los tiene.\n\n" +
            `Borrador del técnico:\n${m.texto}`;

        const salida = await iaTexto({
            modulo: "TICKET_REDACCION",
            entidadId: params.ticketId,
            usuarioId: params.usuarioId ?? null,
            temperatura: 0.2,
            maxTokens: 900,
            mensajes: [
                { role: "system", content: INSTRUCCIONES },
                { role: "user", content: `${contexto}\n\n---\n${pedido}` },
            ],
        });

        return { texto: limpiarSalida(m.restaurar(salida)), basadaEn: null };
    }

    const pedido =
        params.modo === "INDICACIONES"
            ? "Redacta la respuesta al cliente siguiendo esta indicación del técnico " +
            "(es lo que se le quiere comunicar; no agregues otros compromisos):\n" +
            (params.instruccion ?? "").slice(0, MAX_CHARS_INSTRUCCION)
            : "Redacta la respuesta de soporte al último mensaje del cliente. Si el problema ya se está atendiendo, informa el estado " +
            "según el hilo; si falta información para avanzar, pídela de forma concreta. No inventes lo que soporte hizo o hará.";

    /* Referencias: respuestas guardadas (ambos modos) y respuestas pasadas parecidas (solo SUGERIR) */
    const [guardadas, ejemplos] = await Promise.all([
        respuestasGuardadasParaIa(),
        params.modo === "SUGERIR"
            ? ejemplosRespuestasPasadas(
                params.ticketId,
                datos.ticket.subject,
                [...datos.ticket.messages].reverse().find((m) => m.direction === "INBOUND")?.bodyText ?? ""
            )
            : Promise.resolve(""),
    ]);

    const referencias =
        (guardadas.texto ? `\n\n---\nRespuestas guardadas del equipo:\n${guardadas.texto}` : "") +
        (ejemplos ? `\n\n---\nRespuestas de soporte a tickets parecidos (otros clientes, solo referencia):\n${ejemplos}` : "");

    const r = await iaJson<{ texto: string; respuestaGuardada: number | null }>({
        modulo: "TICKET_REDACCION",
        entidadId: params.ticketId,
        usuarioId: params.usuarioId ?? null,
        temperatura: 0.4,
        maxTokens: 1_000,
        esquema: ESQUEMA_REDACCION,
        mensajes: [
            { role: "system", content: `${INSTRUCCIONES} ${REGLAS_REFERENCIAS}` },
            { role: "user", content: `${contexto}${referencias}\n\n---\n${pedido}` },
        ],
    });

    const basadaEn = guardadas.lista.find((g) => g.id === r.respuestaGuardada) ?? null;

    if (basadaEn) {
        await prisma.ticketRespuestaPredefinida
            .update({ where: { id: basadaEn.id }, data: { usos: { increment: 1 } } })
            .catch(() => undefined);
    }

    return { texto: limpiarSalida(String(r.texto ?? "")), basadaEn };
}