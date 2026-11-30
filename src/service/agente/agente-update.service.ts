// src/service/agente/agente-update.service.ts
//
// Autoactualización del agente Windows y parámetros que el backend entrega al agente.
//
// Variables de entorno:
//   - AGENT_RECOMMENDED_VERSION: versión objetivo (la misma que marca «desactualizado»).
//   - AGENT_UPDATE_MODO: OFF (por defecto) | PILOTO | TODOS.
//   - AGENT_UPDATE_PILOTO_IDS: ids de equipo separados por coma (solo en modo PILOTO).
//   - AGENT_INTERVALO_ENVIO_DIAS: cada cuántos días envía inventario el agente (7 por defecto).
//   - AGENT_RELEASES_DIR: carpeta de versiones (por defecto <cwd>/agent-releases/windows).
//
// Cada versión publicada es una carpeta agent-releases/windows/<version>/ con los
// archivos permitidos. El manifiesto lleva el SHA-256 de cada archivo: el
// actualizador (update-agent.ps1, tarea SYSTEM) lo verifica antes de reemplazar nada.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const ARCHIVOS_AGENTE_ACTUALIZABLES = [
    "send-inventory.ps1",
    "rids.ico",
    "update-agent.ps1",
] as const;

export type ModoActualizacionAgente = "OFF" | "PILOTO" | "TODOS";

export type ArchivoManifiestoAgente = {
    nombre: string;
    sha256: string;
    bytes: number;
};

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export function versionValida(valor: unknown): valor is string {
    return typeof valor === "string" && VERSION_RE.test(valor.trim());
}

/** > 0 si a es mayor que b, 0 si son iguales, < 0 si a es menor. */
export function compararVersiones(a: string, b: string): number {
    const pa = a.trim().split(".").map(Number);
    const pb = b.trim().split(".").map(Number);

    for (let i = 0; i < 3; i++) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff !== 0) return diff;
    }

    return 0;
}

/** Cada cuántos días envía inventario el agente (1 a 30; 7 por defecto). */
export function intervaloEnvioDias(): number {
    const valor = Number(process.env.AGENT_INTERVALO_ENVIO_DIAS);

    return Number.isInteger(valor) && valor >= 1 && valor <= 30 ? valor : 7;
}

export function versionObjetivoAgente(): string | null {
    const valor = process.env.AGENT_RECOMMENDED_VERSION?.trim() ?? "";

    return versionValida(valor) ? valor : null;
}

export function modoActualizacionAgente(): ModoActualizacionAgente {
    const valor = process.env.AGENT_UPDATE_MODO?.trim().toUpperCase();

    return valor === "PILOTO" || valor === "TODOS" ? valor : "OFF";
}

export function idsPilotoActualizacion(): number[] {
    return (process.env.AGENT_UPDATE_PILOTO_IDS ?? "")
        .split(/[,;\s]+/)
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v > 0);
}

export function equipoHabilitadoParaActualizar(equipoId: number): boolean {
    const modo = modoActualizacionAgente();

    if (modo === "TODOS") return true;
    if (modo === "PILOTO") return idsPilotoActualizacion().includes(equipoId);

    return false;
}

export function carpetaVersionesAgente(): string {
    const configurada = process.env.AGENT_RELEASES_DIR?.trim();

    return configurada
        ? path.resolve(configurada)
        : path.resolve(process.cwd(), "agent-releases", "windows");
}

/** Ruta absoluta de un archivo publicado, o null si la versión o el nombre no son válidos. */
export function rutaArchivoVersionAgente(version: string, nombre: string): string | null {
    if (!versionValida(version)) return null;
    if (!(ARCHIVOS_AGENTE_ACTUALIZABLES as readonly string[]).includes(nombre)) return null;

    const ruta = path.join(carpetaVersionesAgente(), version.trim(), nombre);

    return existsSync(ruta) && statSync(ruta).isFile() ? ruta : null;
}

/* SHA-256 por archivo; se recalcula si el archivo cambia (mtime y tamaño). */
const cacheHash = new Map<string, string>();

function hashArchivo(ruta: string): { sha256: string; bytes: number } {
    const info = statSync(ruta);
    const clave = `${ruta}|${info.mtimeMs}|${info.size}`;

    let sha256 = cacheHash.get(clave);

    if (!sha256) {
        sha256 = createHash("sha256").update(readFileSync(ruta)).digest("hex");
        cacheHash.set(clave, sha256);
    }

    return { sha256, bytes: info.size };
}

/**
 * Archivos de una versión publicada, con su SHA-256. null si la versión no
 * está publicada o si su send-inventory.ps1 no declara esa misma versión
 * (evita publicar por error una carpeta con el script de otra versión).
 */
export function manifiestoVersionAgente(version: string): ArchivoManifiestoAgente[] | null {
    const rutaScript = rutaArchivoVersionAgente(version, "send-inventory.ps1");

    if (!rutaScript) return null;

    const contenido = readFileSync(rutaScript, "utf8");
    const declarada = /\$AgentScriptVersion\s*=\s*"([^"]+)"/.exec(contenido)?.[1]?.trim();

    if (declarada !== version.trim()) {
        console.warn(
            `[agent-update] ${rutaScript} declara la versión ${declarada ?? "(ninguna)"}, no ${version}: no se publica.`
        );
        return null;
    }

    const archivos: ArchivoManifiestoAgente[] = [];

    for (const nombre of ARCHIVOS_AGENTE_ACTUALIZABLES) {
        const ruta = rutaArchivoVersionAgente(version, nombre);
        if (!ruta) continue;

        archivos.push({ nombre, ...hashArchivo(ruta) });
    }

    return archivos;
}