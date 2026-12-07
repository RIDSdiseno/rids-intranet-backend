export type AdjuntoTicket = {
    id: number;
    filename: string;
    mimeType: string;
    bytes: number;
    url: string;
    storagePath: string | null;
    isInline: boolean;
};
/**
 * Bloque de texto con los adjuntos para el prompt, o "" si no hay.
 * Nunca lanza: un adjunto que no se puede leer queda solo con su nombre.
 */
export declare function adjuntosParaIa(adjuntos: AdjuntoTicket[]): Promise<string>;
//# sourceMappingURL=ticket-adjuntos-texto.service.d.ts.map