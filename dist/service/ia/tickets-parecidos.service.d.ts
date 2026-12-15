export type TicketParecido = {
    id: number;
    /** Asunto anonimizado. */
    asunto: string;
    /** Primer mensaje del solicitante (lo que pidió), anonimizado y recortado. */
    problema: string;
    /** Respuestas de soporte al cliente, de la más antigua a la más reciente (anonimizadas y recortadas). */
    respuestas: string[];
};
/** Palabras del asunto que sirven para buscar (sin palabras vacías ni números). */
export declare function palabrasClaveAsunto(asunto: string): string[];
/** Palabras más repetidas del cuerpo (mín. 4 letras), sin correos, enlaces, números ni palabras vacías. */
export declare function palabrasClaveContenido(contenido: string, excluir: string[]): string[];
/**
 * Tickets CLOSED/RESOLVED de los últimos 180 días que comparten palabras clave con el actual.
 * Puntaje: cada palabra del asunto actual que aparece vale 2; cada palabra del contenido, 1. Si una palabra aparece
 * en muchos de los candidatos (más del 30 %, con al menos 4), es genérica y vale la mitad.
 * Se exige al menos 2 palabras distintas en común (o 1 si solo hay una palabra clave) y puntaje ≥ 3
 * (o ≥ 2 si hay pocas claves); se ordena por puntaje y luego por fecha.
 */
export declare function buscarTicketsParecidos(ticketId: number, actual: {
    asunto: string;
    contenido?: string | null;
}, opciones: {
    max: number;
    maxCharsRespuesta: number;
}): Promise<TicketParecido[]>;
//# sourceMappingURL=tickets-parecidos.service.d.ts.map