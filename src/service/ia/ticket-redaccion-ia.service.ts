// src/service/ia/ticket-redaccion-ia.service.ts
// IA en tickets (Fase 2): asistencia para redactar la respuesta al cliente.
//   SUGERIR       → borrador de respuesta al último mensaje del hilo
//   MEJORAR       → corrige ortografía y redacción del texto del técnico, sin cambiar el contenido
//   INDICACIONES  → redacta el correo a partir de una instrucción corta del técnico
// El texto vuelve al cuadro de respuesta; siempre lo revisa y envía el técnico.
// Tono formal, de usted, con la misma estructura de la plantilla actual.

import { anonimizarTexto, iaTexto } from "./ia-cliente.service.js";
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

export async function redactarRespuestaTicketIA(params: {
    ticketId: number;
    modo: ModoRedaccion;
    /** Texto actual del cuadro de respuesta (MEJORAR; opcional en los otros como referencia). */
    texto?: string;
    /** Instrucción corta del técnico (INDICACIONES). */
    instruccion?: string;
    usuarioId?: number | null;
}): Promise<string | null> {
    const datos = await cargarHiloTicket(params.ticketId);
    if (!datos) return null;

    const contacto = datos.ticket.requester?.nombre?.trim() || "";

    const contexto =
        `Asunto: ${anonimizarTexto(datos.ticket.subject)}\n` +
        `Empresa cliente: ${datos.ticket.empresa?.nombre ?? "—"}\n` +
        `Nombre del contacto: ${contacto || "(desconocido: usa «Estimado(a)»)"}\n\n` +
        `Hilo (del más antiguo al más reciente):\n${datos.hilo || "(sin mensajes)"}` +
        (datos.adjuntos ? `\n\n${datos.adjuntos}` : "");

    let pedido: string;
    let restaurar = (s: string) => s;

    if (params.modo === "MEJORAR") {
        const m = enmascarar((params.texto ?? "").slice(0, MAX_CHARS_TEXTO_TECNICO));
        restaurar = m.restaurar;

        pedido =
            "Corrige la ortografía, la gramática y la redacción del siguiente borrador del técnico, con tono formal de usted. " +
            "No agregues información, pasos ni compromisos nuevos y no quites contenido; mantén el saludo y el cierre si los tiene.\n\n" +
            `Borrador del técnico:\n${m.texto}`;
    } else if (params.modo === "INDICACIONES") {
        pedido =
            "Redacta la respuesta al cliente siguiendo esta indicación del técnico " +
            "(es lo que se le quiere comunicar; no agregues otros compromisos):\n" +
            (params.instruccion ?? "").slice(0, MAX_CHARS_INSTRUCCION);
    } else {
        pedido =
            "Redacta la respuesta de soporte al último mensaje del cliente. Si el problema ya se está atendiendo, informa el estado " +
            "según el hilo; si falta información para avanzar, pídela de forma concreta. No inventes lo que soporte hizo o hará.";
    }

    const salida = await iaTexto({
        modulo: "TICKET_REDACCION",
        entidadId: params.ticketId,
        usuarioId: params.usuarioId ?? null,
        temperatura: params.modo === "MEJORAR" ? 0.2 : 0.4,
        maxTokens: 900,
        mensajes: [
            { role: "system", content: INSTRUCCIONES },
            { role: "user", content: `${contexto}\n\n---\n${pedido}` },
        ],
    });

    return limpiarSalida(restaurar(salida));
}