export declare const TIPOS_NO_TICKET: readonly ["RESPUESTA_AUTOMATICA", "BOLETIN_PUBLICIDAD", "NOTIFICACION_SISTEMA", "AGRADECIMIENTO_CIERRE", "SPAM", "OTRO"];
/** Detalle del resumen (Ticket.aiSummaryDetalle). */
export type DetalleResumenTicket = {
    problema: string;
    datosClave: string[];
    acciones: string[];
    pendiente: string;
    adjuntos: string[];
    /** Qué se hizo en tickets parecidos ya cerrados (solo los que tratan del mismo problema). */
    solucionesAnteriores: Array<{
        ticketId: number;
        solucion: string;
    }>;
    /** Qué probar, solo si lo respaldan esos tickets. Vacío si no. */
    posibleSolucion: string;
    /** Tickets parecidos que se le pasaron a la IA (0 = no se encontró ninguno). */
    ticketsRevisados?: number;
};
export type ResultadoTicketIa = {
    aiSummary: string | null;
    aiSummaryAt: Date | null;
    aiSummaryDetalle: unknown;
    aiNoTicket: boolean | null;
    aiNoTicketTipo: string | null;
    aiNoTicketMotivo: string | null;
};
export declare function cargarHiloTicket(ticketId: number): Promise<{
    ticket: {
        empresa: {
            nombre: string;
        };
        status: import("@prisma/client").$Enums.TicketStatus;
        id: number;
        subject: string;
        priority: import("@prisma/client").$Enums.TicketPriority;
        channel: import("@prisma/client").$Enums.TicketChannel;
        requester: {
            nombre: string;
        } | null;
        assignee: {
            nombre: string;
        } | null;
        messages: {
            createdAt: Date;
            attachments: {
                id: number;
                url: string;
                bytes: number;
                filename: string;
                mimeType: string;
                isInline: boolean;
                storagePath: string | null;
            }[];
            direction: import("@prisma/client").$Enums.MessageDirection;
            bodyText: string | null;
            bodyHtml: string | null;
        }[];
    };
    hilo: string;
    adjuntos: string;
} | null>;
/**
 * Genera el resumen y, si se pide, evalúa si el correo que abrió el ticket es un ticket real.
 * Lanza error si la IA no está disponible o falla (quien llama decide).
 */
export declare function analizarTicketIA(ticketId: number, opciones: {
    evaluarNoTicket: boolean;
    usuarioId?: number | null;
}): Promise<ResultadoTicketIa | null>;
export declare function programarAnalisisTicketIA(ticketId: number, evaluarNoTicket: boolean): void;
/** Se llama una vez al arrancar el servidor (server.ts). */
export declare function iniciarTicketIA(): void;
//# sourceMappingURL=ticket-ia.service.d.ts.map