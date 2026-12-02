import type { Request } from "express";
export type AutenticacionAgente = {
    tipo: "TOKEN";
    tokenId: number;
    equipoId: number | null;
} | {
    tipo: "KEY_GLOBAL";
};
export declare const VIGENCIA_CODIGO_HORAS = 24;
export declare function hashSecreto(valor: string): string;
/** Código de 8 caracteres, presentado como XXXX-XXXX. */
export declare function generarCodigoInstalacion(): string;
/** Mayúsculas y solo letras/números: «abcd-efgh» y «ABCDEFGH» son el mismo código. */
export declare function normalizarCodigoInstalacion(valor: unknown): string;
export declare function generarTokenAgente(): string;
/**
 * Comparación de secretos en tiempo constante. Se comparan los SHA-256 (siempre
 * 32 bytes), así tampoco se filtra el largo del secreto esperado.
 */
export declare function secretoIgual(esperado: string | null | undefined, recibido: string | null | undefined): boolean;
export declare function keyGlobalValida(recibida: string | undefined): boolean;
/**
 * Fecha de corte en una variable de entorno (ISO, ej. 2027-01-31T23:59:59-03:00).
 * Sin variable = sin corte. Una fecha inválida cuenta como vencida (se prefiere
 * cortar a dejar abierta una compatibilidad por un error de tipeo) y se avisa en el log.
 */
export declare function corteVencido(nombreVariable: string, ahora?: number): boolean;
/**
 * Token del equipo (si viene) o key global. null = no autorizado.
 * Si viene un token, la key global NO se usa como respaldo: un token revocado
 * debe dejar de funcionar aunque el equipo tenga la key antigua.
 */
export declare function autenticarAgente(req: Request): Promise<AutenticacionAgente | null>;
/**
 * Asocia el token al equipo y revoca los otros tokens activos de ese equipo
 * (reinstalación: queda válido solo el último).
 */
export declare function vincularTokenAEquipo(tokenId: number, equipoId: number): Promise<void>;
/**
 * El equipo ya tuvo token (activo, revocado o reemplazado). Desde ese momento la
 * key global no sirve para ese equipo: si no, una revocación desde el CRM se
 * podría saltar enviando con la key antigua.
 */
export declare function equipoTuvoToken(equipoId: number): Promise<boolean>;
export declare const MENSAJE_KEY_GLOBAL_RECHAZADA = "Este equipo usa token propio: la key global ya no es v\u00E1lida. Reinstale el agente con Inventario.bat y un c\u00F3digo de instalaci\u00F3n del CRM.";
/** Revoca todos los tokens activos del equipo. Devuelve cuántos revocó. */
export declare function revocarTokensEquipo(equipoId: number, motivo: string): Promise<number>;
//# sourceMappingURL=agente-auth.service.d.ts.map