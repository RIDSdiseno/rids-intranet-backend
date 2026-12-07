// src/service/ia/ia-cliente.service.ts
// Cliente común para llamar a la IA (OpenAI, Chat Completions) desde el CRM.
// - Registra cada llamada en IaLlamada (módulo, tokens, error, duración).
// - Límite de llamadas por 24 h (IA_MAX_LLAMADAS_DIA) y timeout.
// - Nunca debe bloquear un flujo: quien llama decide qué hacer si falla.
//
// Variables de entorno:
//   OPENAI_API_KEY        (ya existe, la usa el flujo de WhatsApp)
//   IA_TICKETS_MODEL      modelo para tickets; si no está, OPENAI_MODEL; si no, gpt-4o-mini
//   IA_TICKETS=false      apaga la IA de tickets (resumen, «no es ticket» y redacción)
//   IA_MAX_LLAMADAS_DIA   tope de llamadas en las últimas 24 h (por defecto 500)

import { prisma } from "../../lib/prisma.js";

const URL_OPENAI = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 30_000;

/** La IA no está disponible (apagada, sin clave o sobre el límite): no es un error del código. */
export class IaNoDisponibleError extends Error { }

export function configIa() {
    return {
        apiKey: process.env.OPENAI_API_KEY ?? "",
        modelo: process.env.IA_TICKETS_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini",
        activo: process.env.IA_TICKETS !== "false",
        maxDia: Number(process.env.IA_MAX_LLAMADAS_DIA ?? 500) || 500,
    };
}

export type MensajeIa = { role: "system" | "user" | "assistant"; content: string };

type ParamsLlamada = {
    /** Para el registro: TICKET_ANALISIS, TICKET_REDACCION, ... */
    modulo: string;
    entidadId?: number | null;
    usuarioId?: number | null;
    mensajes: MensajeIa[];
    temperatura?: number;
    maxTokens?: number;
};

async function registrar(datos: {
    modulo: string;
    entidadId: number | null;
    usuarioId: number | null;
    modelo: string;
    tokensEntrada: number | null;
    tokensSalida: number | null;
    ok: boolean;
    error: string | null;
    duracionMs: number;
}) {
    try {
        await prisma.iaLlamada.create({ data: { ...datos, error: datos.error?.slice(0, 500) ?? null } });
    } catch (error) {
        console.error("[IA] No se pudo registrar la llamada:", error instanceof Error ? error.message : error);
    }
}

async function llamar(params: ParamsLlamada, responseFormat?: unknown): Promise<string> {
    const cfg = configIa();

    if (!cfg.activo) throw new IaNoDisponibleError("La IA de tickets está desactivada (IA_TICKETS=false).");
    if (!cfg.apiKey) throw new IaNoDisponibleError("Falta OPENAI_API_KEY en el servidor.");

    const desde = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const usadas = await prisma.iaLlamada.count({ where: { createdAt: { gte: desde } } });

    if (usadas >= cfg.maxDia) {
        throw new IaNoDisponibleError(`Se alcanzó el límite de ${cfg.maxDia} llamadas a la IA en 24 horas (IA_MAX_LLAMADAS_DIA).`);
    }

    const inicio = Date.now();
    let tokensEntrada: number | null = null;
    let tokensSalida: number | null = null;

    const pedir = async (conTemperatura: boolean) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

        try {
            const resp = await fetch(URL_OPENAI, {
                method: "POST",
                headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: cfg.modelo,
                    messages: params.mensajes,
                    max_completion_tokens: params.maxTokens ?? 800,
                    ...(conTemperatura && params.temperatura !== undefined ? { temperature: params.temperatura } : {}),
                    ...(responseFormat ? { response_format: responseFormat } : {}),
                }),
                signal: controller.signal,
            });

            const data = (await resp.json().catch(() => null)) as any;
            return { resp, data };
        } finally {
            clearTimeout(timer);
        }
    };

    try {
        let { resp, data } = await pedir(true);

        // Algunos modelos no aceptan temperature: se reintenta una vez sin ella.
        if (!resp.ok && params.temperatura !== undefined && /temperature/i.test(String(data?.error?.message ?? ""))) {
            ({ resp, data } = await pedir(false));
        }

        if (!resp.ok) throw new Error(data?.error?.message ?? `OpenAI respondió HTTP ${resp.status}`);

        tokensEntrada = Number(data?.usage?.prompt_tokens ?? 0) || null;
        tokensSalida = Number(data?.usage?.completion_tokens ?? 0) || null;

        const contenido = data?.choices?.[0]?.message?.content;
        if (typeof contenido !== "string" || !contenido.trim()) throw new Error("La IA devolvió una respuesta vacía.");

        await registrar({
            modulo: params.modulo,
            entidadId: params.entidadId ?? null,
            usuarioId: params.usuarioId ?? null,
            modelo: cfg.modelo,
            tokensEntrada,
            tokensSalida,
            ok: true,
            error: null,
            duracionMs: Date.now() - inicio,
        });

        return contenido.trim();
    } catch (error) {
        const abortado = error instanceof Error && error.name === "AbortError";
        const mensaje = abortado ? "La IA tardó demasiado en responder." : error instanceof Error ? error.message : String(error);

        await registrar({
            modulo: params.modulo,
            entidadId: params.entidadId ?? null,
            usuarioId: params.usuarioId ?? null,
            modelo: cfg.modelo,
            tokensEntrada,
            tokensSalida,
            ok: false,
            error: mensaje,
            duracionMs: Date.now() - inicio,
        });

        throw new Error(mensaje);
    }
}

/** Respuesta en JSON validada contra un esquema (structured outputs, strict). */
export async function iaJson<T>(params: ParamsLlamada & { esquema: { name: string; schema: Record<string, unknown> } }): Promise<T> {
    const texto = await llamar(params, {
        type: "json_schema",
        json_schema: { name: params.esquema.name, strict: true, schema: params.esquema.schema },
    });

    try {
        return JSON.parse(texto) as T;
    } catch {
        throw new Error("La IA devolvió un JSON inválido.");
    }
}

/** Respuesta de texto libre (redacción). */
export async function iaTexto(params: ParamsLlamada): Promise<string> {
    return llamar(params);
}

/* =========================================================
   PRIVACIDAD: se manda a la IA solo lo necesario
========================================================= */

/** Quita correos, RUT y teléfonos (no hacen falta para resumir ni redactar). */
export function anonimizarTexto(texto: string): string {
    return texto
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[correo]")
        .replace(/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, "[rut]")
        // Celulares chilenos (+56 9 XXXX XXXX / 9XXXXXXXX); no toca folios ni montos de 8 dígitos.
        .replace(/(?:\+?56\s?)?\b9\s?\d{4}\s?\d{4}\b/g, "[teléfono]");
}

/** Corta el historial citado de un correo («El ... escribió:», «De: ... Enviado:», líneas con «>»). */
export function quitarHistorialCorreo(texto: string): string {
    const lineas = texto.replace(/\r\n/g, "\n").split("\n");
    const salida: string[] = [];

    for (let i = 0; i < lineas.length; i++) {
        const linea = lineas[i] ?? "";
        const limpia = linea.trim();

        if (/^(El|On)\s.+(escribió|wrote):?$/i.test(limpia)) break;
        if (/^(De|From):\s/i.test(limpia) && /^(Enviado|Sent|Fecha|Date):\s/i.test((lineas[i + 1] ?? "").trim())) break;
        if (/^-{2,}\s*(Mensaje original|Original Message)/i.test(limpia)) break;
        if (/^_{10,}$/.test(limpia)) break;
        if (limpia.startsWith(">")) continue;

        salida.push(linea);
    }

    return salida.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}