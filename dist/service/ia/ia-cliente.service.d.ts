/** La IA no está disponible (apagada, sin clave o sobre el límite): no es un error del código. */
export declare class IaNoDisponibleError extends Error {
}
export declare function configIa(): {
    apiKey: string;
    modelo: string;
    activo: boolean;
    maxDia: number;
};
export type MensajeIa = {
    role: "system" | "user" | "assistant";
    content: string;
};
type ParamsLlamada = {
    /** Para el registro: TICKET_ANALISIS, TICKET_REDACCION, ... */
    modulo: string;
    entidadId?: number | null;
    usuarioId?: number | null;
    mensajes: MensajeIa[];
    temperatura?: number;
    maxTokens?: number;
};
/** Respuesta en JSON validada contra un esquema (structured outputs, strict). */
export declare function iaJson<T>(params: ParamsLlamada & {
    esquema: {
        name: string;
        schema: Record<string, unknown>;
    };
}): Promise<T>;
/** Respuesta de texto libre (redacción). */
export declare function iaTexto(params: ParamsLlamada): Promise<string>;
/** Quita correos, RUT y teléfonos (no hacen falta para resumir ni redactar). */
export declare function anonimizarTexto(texto: string): string;
/** Corta el historial citado de un correo («El ... escribió:», «De: ... Enviado:», líneas con «>»). */
export declare function quitarHistorialCorreo(texto: string): string;
export {};
//# sourceMappingURL=ia-cliente.service.d.ts.map