export type ModoRedaccion = "SUGERIR" | "MEJORAR" | "INDICACIONES";
export declare const MAX_CHARS_TEXTO_TECNICO = 8000;
export declare const MAX_CHARS_INSTRUCCION = 500;
export type RespuestaGuardadaUsada = {
    id: number;
    titulo: string;
};
export type ResultadoRedaccion = {
    texto: string;
    /** Respuesta guardada que la IA usó como base (solo SUGERIR / INDICACIONES). */
    basadaEn: RespuestaGuardadaUsada | null;
};
export declare function redactarRespuestaTicketIA(params: {
    ticketId: number;
    modo: ModoRedaccion;
    /** Texto actual del cuadro de respuesta (MEJORAR; opcional en los otros como referencia). */
    texto?: string;
    /** Instrucción corta del técnico (INDICACIONES). */
    instruccion?: string;
    usuarioId?: number | null;
}): Promise<ResultadoRedaccion | null>;
//# sourceMappingURL=ticket-redaccion-ia.service.d.ts.map