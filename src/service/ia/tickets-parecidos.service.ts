// src/service/ia/tickets-parecidos.service.ts
// Busca tickets ya cerrados que traten de un problema parecido y devuelve, de cada uno, el problema que
// reportó el solicitante y las respuestas de soporte al cliente (sin notas internas ni el acuse automático),
// anonimizados, para dárselos a la IA como referencia.
// Lo usan el resumen del ticket («Soluciones anteriores» / «Posible solución») y «Sugerir respuesta».
//
// Búsqueda: palabras clave del asunto y del primer mensaje del solicitante del ticket actual, comparadas con
// el asunto, el resumen IA y el primer mensaje del solicitante de los tickets anteriores.

import { prisma } from "../../lib/prisma.js";
import { anonimizarTexto, quitarHistorialCorreo } from "./ia-cliente.service.js";

const DIAS_BUSQUEDA = 180;
const MAX_CANDIDATOS = 40;
const MAX_CLAVES_ASUNTO = 5;
const MAX_CLAVES_CONTENIDO = 6;
const MAX_CHARS_PROBLEMA = 600;
/** Una palabra que aparece en más de esta fracción de los candidatos se considera genérica y vale la mitad. */
const FRACCION_GENERICA = 0.3;

/** Acuse automático de recepción: no dice nada de la solución. */
const RE_ACUSE = /hemos recibido correctamente su solicitud|ha sido ingresado en nuestro sistema/i;

const PALABRAS_VACIAS = new Set([
    "para", "como", "esta", "este", "estos", "estas", "sobre", "desde", "hasta", "entre", "favor", "porfavor", "hola",
    "gracias", "buenas", "buenos", "dias", "tardes", "consulta", "solicitud", "solicito", "ayuda", "urgente", "problema",
    "problemas", "ticket", "tema", "caso", "respuesta", "correo", "mail", "email", "envio", "enviar", "fwd", "rv", "re",
    "importante", "revisar", "revision", "necesito", "requiere", "requerimiento", "soporte", "asunto", "nuevo", "nueva",
    "con", "los", "las", "del", "por", "una", "uno", "que", "sin", "mas", "hay", "les", "sus", "ver", "sra", "sr", "ayer", "hoy",
    // Frecuentes en el cuerpo de un correo y que no describen el problema
    "saludos", "cordiales", "cordial", "atentamente", "estimado", "estimada", "estimados", "estimadas", "quedo", "quedamos",
    "atento", "atenta", "atentos", "muchas", "adjunto", "adjunta", "adjuntos", "enviado", "iphone", "android", "outlook",
    "puede", "pueden", "podrian", "podria", "pueda", "favor", "ustedes", "usted", "nosotros", "nuestro", "nuestra", "tiene",
    "tenemos", "tengo", "esto", "todo", "todos", "cuando", "donde", "porque", "pero", "tambien", "ahora", "bien", "dia",
    "semana", "manana", "momento", "mismo", "misma", "saber", "indicar", "indica", "comento", "comentar", "cliente",
    "correo", "telefono", "celular", "whatsapp", "rids", "asesorias", "ltda", "spa",
    // Genéricas de soporte: aparecen en casi cualquier ticket y no distinguen el problema
    "tecnico", "tecnica", "tecnicos", "apoyo", "equipo", "equipos", "computador", "computadores", "usuario", "usuarios",
    "trabajo", "oficina", "funciona", "funcionando", "realizar", "realizado", "solucion", "solucionar", "gestion",
]);

export type TicketParecido = {
    id: number;
    /** Asunto anonimizado. */
    asunto: string;
    /** Primer mensaje del solicitante (lo que pidió), anonimizado y recortado. */
    problema: string;
    /** Respuestas de soporte al cliente, de la más antigua a la más reciente (anonimizadas y recortadas). */
    respuestas: string[];
};

function normalizar(palabra: string) {
    return palabra.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function palabras(texto: string) {
    return texto.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Palabras del asunto que sirven para buscar (sin palabras vacías ni números). */
export function palabrasClaveAsunto(asunto: string) {
    const claves: string[] = [];

    for (const palabra of palabras(asunto)) {
        if (palabra.length < 3 || /^\d+$/.test(palabra) || PALABRAS_VACIAS.has(normalizar(palabra)) || claves.includes(palabra)) continue;
        claves.push(palabra);
        if (claves.length >= MAX_CLAVES_ASUNTO) break;
    }

    return claves;
}

/** Palabras más repetidas del cuerpo (mín. 4 letras), sin correos, enlaces, números ni palabras vacías. */
export function palabrasClaveContenido(contenido: string, excluir: string[]) {
    const limpio = quitarHistorialCorreo(contenido)
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ")
        .replace(/https?:\/\/\S+/gi, " ")
        .slice(0, 3_000);

    const conteo = new Map<string, number>();
    for (const palabra of palabras(limpio)) {
        if (palabra.length < 4 || /\d/.test(palabra) || PALABRAS_VACIAS.has(normalizar(palabra)) || excluir.includes(palabra)) continue;
        conteo.set(palabra, (conteo.get(palabra) ?? 0) + 1);
    }

    return [...conteo.entries()]
        .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
        .slice(0, MAX_CLAVES_CONTENIDO)
        .map(([palabra]) => palabra);
}

/**
 * Tickets CLOSED/RESOLVED de los últimos 180 días que comparten palabras clave con el actual.
 * Puntaje: cada palabra del asunto actual que aparece vale 2; cada palabra del contenido, 1. Si una palabra aparece
 * en muchos de los candidatos (más del 30 %, con al menos 4), es genérica y vale la mitad.
 * Se exige al menos 2 palabras distintas en común (o 1 si solo hay una palabra clave) y puntaje ≥ 3
 * (o ≥ 2 si hay pocas claves); se ordena por puntaje y luego por fecha.
 */
export async function buscarTicketsParecidos(
    ticketId: number,
    actual: { asunto: string; contenido?: string | null },
    opciones: { max: number; maxCharsRespuesta: number },
): Promise<TicketParecido[]> {
    const clavesAsunto = palabrasClaveAsunto(actual.asunto);
    const clavesContenido = actual.contenido ? palabrasClaveContenido(actual.contenido, clavesAsunto) : [];
    const claves = [...clavesAsunto, ...clavesContenido];
    if (!claves.length) return [];

    const candidatos = await prisma.ticket.findMany({
        where: {
            id: { not: ticketId },
            deletedAt: null,
            status: { in: ["CLOSED", "RESOLVED"] },
            createdAt: { gte: new Date(Date.now() - DIAS_BUSQUEDA * 86_400_000) },
            OR: claves.flatMap((c) => [
                { subject: { contains: c, mode: "insensitive" as const } },
                { aiSummary: { contains: c, mode: "insensitive" as const } },
                {
                    messages: {
                        some: { direction: "INBOUND" as const, isInternal: false, bodyText: { contains: c, mode: "insensitive" as const } },
                    },
                },
            ]),
        },
        orderBy: { createdAt: "desc" },
        take: MAX_CANDIDATOS,
        select: {
            id: true,
            subject: true,
            aiSummary: true,
            messages: {
                where: { isInternal: false },
                orderBy: { createdAt: "asc" },
                take: 15,
                select: { direction: true, bodyText: true },
            },
        },
    });

    const minimoDistintas = Math.min(2, claves.length);
    const minimoPuntaje = claves.length >= 3 ? 3 : 2;

    const filas = candidatos.map((t) => {
        const primerMensaje = quitarHistorialCorreo(t.messages.find((m) => m.direction === "INBOUND")?.bodyText ?? "").trim();
        const texto = `${t.subject} ${t.aiSummary ?? ""} ${primerMensaje.slice(0, 3_000)}`.toLowerCase();
        return { t, primerMensaje, presentes: new Set(claves.filter((c) => texto.includes(c))) };
    });

    /* Peso de cada palabra: la mitad si aparece en demasiados candidatos (genérica) */
    const genericas = new Set(
        claves.filter((c) => {
            const en = filas.filter((f) => f.presentes.has(c)).length;
            return en >= 4 && en > filas.length * FRACCION_GENERICA;
        })
    );
    const peso = (c: string) => (clavesAsunto.includes(c) ? 2 : 1) * (genericas.has(c) ? 0.5 : 1);

    console.log(
        `[IA] Parecidos #${ticketId} · claves: ${claves.join(", ")}` +
        (genericas.size ? ` · genéricas: ${[...genericas].join(", ")}` : "") +
        ` · candidatos: ${candidatos.length}`
    );

    return filas
        .map(({ t, primerMensaje, presentes }) => {
            const puntaje = [...presentes].reduce((s, c) => s + peso(c), 0);

            const respuestas = t.messages
                .filter((m) => m.direction === "OUTBOUND")
                .map((m) => quitarHistorialCorreo(m.bodyText ?? "").trim())
                .filter((r) => r.length >= 40 && !RE_ACUSE.test(r))
                .slice(-6)
                .map((r) => anonimizarTexto(r).slice(0, opciones.maxCharsRespuesta));

            return {
                id: t.id,
                asunto: anonimizarTexto(t.subject),
                problema: anonimizarTexto(primerMensaje).slice(0, MAX_CHARS_PROBLEMA),
                respuestas,
                distintas: presentes.size,
                puntaje,
            };
        })
        .filter((t) => t.respuestas.length > 0 && t.distintas >= minimoDistintas && t.puntaje >= minimoPuntaje)
        // sort es estable: a igual puntaje se mantiene el orden por fecha (más reciente primero)
        .sort((a, b) => b.puntaje - a.puntaje)
        .slice(0, opciones.max)
        .map(({ id, asunto, problema, respuestas }) => ({ id, asunto, problema, respuestas }));
}