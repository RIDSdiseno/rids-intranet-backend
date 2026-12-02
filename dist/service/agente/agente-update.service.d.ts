export declare const ARCHIVOS_AGENTE_ACTUALIZABLES: readonly ["send-inventory.ps1", "rids.ico", "update-agent.ps1"];
export type ModoActualizacionAgente = "OFF" | "PILOTO" | "TODOS";
export type ArchivoManifiestoAgente = {
    nombre: string;
    sha256: string;
    bytes: number;
};
export declare function versionValida(valor: unknown): valor is string;
/** > 0 si a es mayor que b, 0 si son iguales, < 0 si a es menor. */
export declare function compararVersiones(a: string, b: string): number;
/** Cada cuántos días envía inventario el agente (1 a 30; 7 por defecto). */
export declare function intervaloEnvioDias(): number;
export declare function versionObjetivoAgente(): string | null;
export declare function modoActualizacionAgente(): ModoActualizacionAgente;
export declare function idsPilotoActualizacion(): number[];
export declare function equipoHabilitadoParaActualizar(equipoId: number): boolean;
export declare function carpetaVersionesAgente(): string;
/** Ruta absoluta de un archivo publicado, o null si la versión o el nombre no son válidos. */
export declare function rutaArchivoVersionAgente(version: string, nombre: string): string | null;
/**
 * Archivos de una versión publicada, con su SHA-256. null si la versión no
 * está publicada o si su send-inventory.ps1 no declara esa misma versión
 * (evita publicar por error una carpeta con el script de otra versión).
 */
export declare function manifiestoVersionAgente(version: string): ArchivoManifiestoAgente[] | null;
//# sourceMappingURL=agente-update.service.d.ts.map