// src/service/ia/ticket-adjuntos-texto.service.ts
// Adjuntos de un ticket para la IA: lista (nombre, tipo, tamaño) y texto de los documentos.
// - Se ignoran los inline (logos de firma, imágenes pegadas en el cuerpo).
// - Se lee el texto de PDF, Word (.docx), Excel (.xlsx/.xls/.csv) y texto plano, con topes.
// - De las imágenes y otros archivos solo se usa el nombre.
// - El texto extraído se guarda en memoria por adjunto (no se vuelve a descargar en cada resumen).
//
// Dependencias nuevas: unpdf (PDF) y mammoth (Word). Excel usa xlsx, que ya está.

import { supabaseAdmin, TICKET_ATTACHMENTS_BUCKET } from "../../lib/supabase/supabase.js";
import { anonimizarTexto } from "./ia-cliente.service.js";

const MAX_BYTES_LEER = 5 * 1024 * 1024;
const MAX_DOCUMENTOS_LEER = 4;
const MAX_CHARS_DOCUMENTO = 3_000;
const MAX_CHARS_TOTAL = 8_000;
const MAX_CACHE = 300;

export type AdjuntoTicket = {
    id: number;
    filename: string;
    mimeType: string;
    bytes: number;
    url: string;
    storagePath: string | null;
    isInline: boolean;
};

type TipoLegible = "PDF" | "WORD" | "EXCEL" | "TEXTO";

function tipoLegible(a: AdjuntoTicket): TipoLegible | null {
    const nombre = a.filename.toLowerCase();
    const mime = a.mimeType.toLowerCase();

    if (mime === "application/pdf" || nombre.endsWith(".pdf")) return "PDF";
    if (nombre.endsWith(".docx") || mime.includes("wordprocessingml")) return "WORD";
    if (/\.(xlsx|xls|csv)$/.test(nombre) || mime.includes("spreadsheetml") || mime === "application/vnd.ms-excel" || mime === "text/csv") return "EXCEL";
    if (/\.(txt|log)$/.test(nombre) || mime === "text/plain") return "TEXTO";
    return null;
}

function etiquetaTipo(a: AdjuntoTicket) {
    const tipo = tipoLegible(a);
    if (tipo) return tipo === "TEXTO" ? "texto" : tipo === "WORD" ? "Word" : tipo === "EXCEL" ? "Excel" : "PDF";
    if (a.mimeType.startsWith("image/")) return "imagen";
    return a.mimeType || "archivo";
}

const cache = new Map<number, string>();

async function descargar(a: AdjuntoTicket): Promise<Buffer> {
    const { data, error } = await supabaseAdmin.storage.from(TICKET_ATTACHMENTS_BUCKET).download(a.storagePath || a.url);
    if (error || !data) throw new Error(error?.message ?? "No se pudo descargar el adjunto");
    return Buffer.from(await data.arrayBuffer());
}

async function extraer(tipo: TipoLegible, buffer: Buffer): Promise<string> {
    if (tipo === "TEXTO") return buffer.toString("utf8");

    if (tipo === "PDF") {
        const { extractText, getDocumentProxy } = await import("unpdf");
        const pdf = await getDocumentProxy(new Uint8Array(buffer));
        const { text } = await extractText(pdf, { mergePages: true });
        return String(text ?? "");
    }

    if (tipo === "WORD") {
        const mammoth = (await import("mammoth")).default;
        const { value } = await mammoth.extractRawText({ buffer });
        return value;
    }

    const XLSX = await import("xlsx");
    const lib = ((XLSX as any).default?.read ? (XLSX as any).default : XLSX) as typeof import("xlsx");
    const wb = lib.read(buffer, { type: "buffer" });

    return wb.SheetNames.slice(0, 3)
        .map((nombre) => {
            const hoja = wb.Sheets[nombre];
            return hoja ? `Hoja «${nombre}»:\n${lib.utils.sheet_to_csv(hoja, { blankrows: false })}` : "";
        })
        .join("\n\n");
}

async function textoDe(a: AdjuntoTicket, tipo: TipoLegible): Promise<string> {
    const enCache = cache.get(a.id);
    if (enCache !== undefined) return enCache;

    const texto = anonimizarTexto((await extraer(tipo, await descargar(a))).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim())
        .slice(0, MAX_CHARS_DOCUMENTO);

    if (cache.size >= MAX_CACHE) {
        const primero = cache.keys().next().value;
        if (primero !== undefined) cache.delete(primero);
    }

    cache.set(a.id, texto);
    return texto;
}

/**
 * Bloque de texto con los adjuntos para el prompt, o "" si no hay.
 * Nunca lanza: un adjunto que no se puede leer queda solo con su nombre.
 */
export async function adjuntosParaIa(adjuntos: AdjuntoTicket[]): Promise<string> {
    const visibles = adjuntos.filter((a) => !a.isInline);
    if (visibles.length === 0) return "";

    const lista = visibles.map((a) => `- ${a.filename} (${etiquetaTipo(a)}, ${Math.max(1, Math.round(a.bytes / 1024))} KB)`);

    const textos: string[] = [];
    let total = 0;
    let leidos = 0;

    for (const a of visibles) {
        const tipo = tipoLegible(a);
        if (!tipo || a.bytes > MAX_BYTES_LEER || leidos >= MAX_DOCUMENTOS_LEER || total >= MAX_CHARS_TOTAL) continue;

        try {
            const texto = (await textoDe(a, tipo)).slice(0, MAX_CHARS_TOTAL - total);
            leidos += 1;
            if (!texto) continue;

            textos.push(`Contenido de «${a.filename}»:\n${texto}`);
            total += texto.length;
        } catch (error) {
            console.warn(`[IA] No se pudo leer el adjunto #${a.id} (${a.filename}):`, error instanceof Error ? error.message : error);
        }
    }

    return [`Adjuntos del hilo:\n${lista.join("\n")}`, ...textos].join("\n\n");
}