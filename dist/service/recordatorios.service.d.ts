/**
 * Cancela los recordatorios automáticos PENDIENTES de uno o varios tickets,
 * de TODOS los técnicos (no solo el asignado).
 *
 * Los avisos «Nuevo ticket recibido» y «Solicitante respondió» se crean para
 * todos los técnicos activos; si solo se cancelaba el del asignado, el resto
 * quedaba PENDIENTE para siempre (se acumularon ~9.600 en tickets cerrados).
 *
 * Se usa al responder al cliente, al cerrar/resolver (uno o masivo),
 * al fusionar y al eliminar tickets.
 */
export declare function cancelarRecordatoriosTicket(ticketIds: number | number[]): Promise<number>;
interface SincronizarRecordatorioBitacoraParams {
    bitacoraId: number;
    tecnicoId: number;
    titulo?: string | null;
    descripcion: string;
    recordatorioAt?: Date | null;
}
interface SincronizarRecordatorioTicketParams {
    ticketId: number;
    tecnicoId: number;
    titulo?: string | null;
    descripcion?: string | null;
    recordatorioAt?: Date | null;
}
interface SincronizarRecordatorioTicketTodosParams {
    ticketId: number;
    titulo?: string | null;
    descripcion?: string | null;
    recordatorioAt?: Date | null;
}
/**
 * Crea, actualiza o cancela el recordatorio de un ticket
 * para todos los técnicos activos.
 *
 * Esto sirve para avisos globales como:
 * - nuevo ticket recibido;
 * - solicitante respondió un ticket.
 */
export declare function sincronizarRecordatorioTicketParaTodos(params: SincronizarRecordatorioTicketTodosParams): Promise<void>;
/**
 * Crea, actualiza o cancela el recordatorio global
 * relacionado con una bitácora.
 */
export declare function sincronizarRecordatorioBitacora(params: SincronizarRecordatorioBitacoraParams): Promise<{
    createdAt: Date;
    updatedAt: Date;
    origen: import("@prisma/client").$Enums.OrigenRecordatorio;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoRecordatorio;
    mensaje: string | null;
    titulo: string;
    creadoPorId: number | null;
    ticketId: number | null;
    visitaId: number | null;
    mantencionId: number | null;
    equipoId: number | null;
    cotizacionId: number | null;
    suscripcionId: number | null;
    bitacoraId: number | null;
    completadoAt: Date | null;
    fechaProgramada: Date;
    destinatarioId: number;
    oportunidadId: number | null;
    leidoAt: Date | null;
    notificadoAt: Date | null;
    canceladoAt: Date | null;
} | null>;
/**
 * Crea, actualiza o cancela el recordatorio global
 * relacionado con un ticket.
 *
 * Este flujo sirve para tickets que quedan en PENDING.
 * Por ejemplo:
 * - Ticket pasa a PENDING: se crea recordatorio.
 * - Ticket sigue PENDING: se actualiza recordatorio existente.
 * - Ticket sale de PENDING: se cancela recordatorio pendiente.
 */
export declare function sincronizarRecordatorioTicket(params: SincronizarRecordatorioTicketParams): Promise<{
    createdAt: Date;
    updatedAt: Date;
    origen: import("@prisma/client").$Enums.OrigenRecordatorio;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoRecordatorio;
    mensaje: string | null;
    titulo: string;
    creadoPorId: number | null;
    ticketId: number | null;
    visitaId: number | null;
    mantencionId: number | null;
    equipoId: number | null;
    cotizacionId: number | null;
    suscripcionId: number | null;
    bitacoraId: number | null;
    completadoAt: Date | null;
    fechaProgramada: Date;
    destinatarioId: number;
    oportunidadId: number | null;
    leidoAt: Date | null;
    notificadoAt: Date | null;
    canceladoAt: Date | null;
} | null>;
/**
 * Obtiene solo usuarios internos que deben recibir
 * recordatorios globales de tickets.
 *
 * Evitamos enviar recordatorios a cuentas CLIENTE,
 * cuentas de empresa o usuarios externos.
 */
export declare function obtenerTecnicosActivosParaRecordatorio(): Promise<{
    id_tecnico: number;
}[]>;
export {};
//# sourceMappingURL=recordatorios.service.d.ts.map