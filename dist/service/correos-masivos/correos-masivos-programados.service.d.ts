import { Prisma } from "@prisma/client";
import { type MailAttachment } from "./correos-masivos.service.js";
export declare class ErrorCorreoProgramado extends Error {
    readonly status: number;
    constructor(status: number, message: string);
}
export type UsuarioProgramador = {
    id?: number | string;
    email?: string | null;
};
export type ContenidoEditor = {
    contentMode: "EDITOR" | "PLANTILLA";
    content?: string;
    sendMode?: "html" | "plain";
};
export type CorreoProgramadoInput = {
    asunto: string;
    bodyHtml?: string | null;
    plantillaId?: number | null;
    adjuntos?: MailAttachment[];
    editor?: ContenidoEditor | null;
    empresaIds?: number[];
    excluidosIds?: number[];
    solicitanteIds?: number[];
    tecnicoIds?: number[];
    programadoPara: string;
};
export type DestinatarioResuelto = {
    id: number;
    nombre: string;
    email: string;
};
export declare function resolverDestinatarios(datos: {
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
}): Promise<DestinatarioResuelto[]>;
export declare function crearCorreoProgramado(entrada: CorreoProgramadoInput, usuario: UsuarioProgramador | undefined): Promise<{
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoCorreoProgramado;
    creadoPorId: number | null;
    iniciadoAt: Date | null;
    jobId: string | null;
    asunto: string;
    canceladoAt: Date | null;
    plantillaId: number | null;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
    creadoPorNombre: string | null;
    actualizadoPorNombre: string | null;
    destinatariosTotal: number | null;
    enviados: number | null;
    fallidos: number | null;
    finalizadoAt: Date | null;
}>;
export declare function listarCorreosProgramados(filtros: {
    estado?: string | undefined;
}): Promise<{
    adjuntos: {
        name: string;
        size: number | null;
    }[];
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoCorreoProgramado;
    creadoPorId: number | null;
    iniciadoAt: Date | null;
    jobId: string | null;
    asunto: string;
    canceladoAt: Date | null;
    plantillaId: number | null;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
    creadoPorNombre: string | null;
    actualizadoPorNombre: string | null;
    destinatariosTotal: number | null;
    enviados: number | null;
    fallidos: number | null;
    finalizadoAt: Date | null;
}[]>;
export declare function obtenerCorreoProgramado(id: number): Promise<{
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoCorreoProgramado;
    creadoPorId: number | null;
    iniciadoAt: Date | null;
    jobId: string | null;
    bodyHtml: string | null;
    asunto: string;
    canceladoAt: Date | null;
    plantillaId: number | null;
    adjuntos: Prisma.JsonValue;
    editor: Prisma.JsonValue;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
    creadoPorNombre: string | null;
    actualizadoPorNombre: string | null;
    destinatariosTotal: number | null;
    enviados: number | null;
    fallidos: number | null;
    finalizadoAt: Date | null;
}>;
export declare function actualizarCorreoProgramado(id: number, entrada: CorreoProgramadoInput, usuario: UsuarioProgramador | undefined): Promise<{
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoCorreoProgramado;
    creadoPorId: number | null;
    iniciadoAt: Date | null;
    jobId: string | null;
    bodyHtml: string | null;
    asunto: string;
    canceladoAt: Date | null;
    plantillaId: number | null;
    adjuntos: Prisma.JsonValue;
    editor: Prisma.JsonValue;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
    creadoPorNombre: string | null;
    actualizadoPorNombre: string | null;
    destinatariosTotal: number | null;
    enviados: number | null;
    fallidos: number | null;
    finalizadoAt: Date | null;
}>;
export declare function cancelarCorreoProgramado(id: number, usuario: UsuarioProgramador | undefined): Promise<{
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoCorreoProgramado;
    creadoPorId: number | null;
    iniciadoAt: Date | null;
    jobId: string | null;
    bodyHtml: string | null;
    asunto: string;
    canceladoAt: Date | null;
    plantillaId: number | null;
    adjuntos: Prisma.JsonValue;
    editor: Prisma.JsonValue;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
    creadoPorNombre: string | null;
    actualizadoPorNombre: string | null;
    destinatariosTotal: number | null;
    enviados: number | null;
    fallidos: number | null;
    finalizadoAt: Date | null;
}>;
/**
 * Lo envía de inmediato. Devuelve la fila de la lista (ENVIANDO, o ERROR si
 * no había destinatarios); el avance se consulta con el jobId.
 */
export declare function enviarAhoraCorreoProgramado(id: number, usuario: UsuarioProgramador | undefined): Promise<{
    adjuntos: {
        name: string;
        size: number | null;
    }[];
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    id: number;
    estado: import("@prisma/client").$Enums.EstadoCorreoProgramado;
    creadoPorId: number | null;
    iniciadoAt: Date | null;
    jobId: string | null;
    asunto: string;
    canceladoAt: Date | null;
    plantillaId: number | null;
    empresaIds: number[];
    excluidosIds: number[];
    solicitanteIds: number[];
    tecnicoIds: number[];
    programadoPara: Date;
    creadoPorNombre: string | null;
    actualizadoPorNombre: string | null;
    destinatariosTotal: number | null;
    enviados: number | null;
    fallidos: number | null;
    finalizadoAt: Date | null;
}>;
/**
 * Toma el envío (PROGRAMADO y vencido → ENVIANDO) y lo despacha.
 * Devuelve false si otro proceso ya lo tomó o no estaba vencido.
 */
export declare function ejecutarCorreoProgramado(id: number, opciones?: {
    inmediato?: boolean;
}): Promise<boolean>;
/** Llamado por el cron: procesa los vencidos y marca los interrumpidos. */
export declare function procesarCorreosProgramados(): Promise<{
    procesados: number;
    interrumpidos: number;
}>;
//# sourceMappingURL=correos-masivos-programados.service.d.ts.map