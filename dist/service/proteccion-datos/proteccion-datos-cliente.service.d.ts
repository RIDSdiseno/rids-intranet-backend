import { type Prisma } from "@prisma/client";
export declare class ErrorProteccionDatosCliente extends Error {
    readonly status: number;
    constructor(status: number, message: string);
}
export type ConteoConsentimientosCliente = {
    total: number;
    aceptados: number;
    rechazados: number;
    revocados: number;
    pendientes: number;
    expirados: number;
};
export declare function listarCampaniasCliente(empresaId: number): Promise<{
    resumen: ConteoConsentimientosCliente;
    campanias: {
        conteo: ConteoConsentimientosCliente;
        nombre: string;
        createdAt: Date;
        origen: string;
        id: number;
        estado: import("@prisma/client").$Enums.EstadoCampaniaProteccionDatos;
        descripcion: string | null;
        fechaInicio: Date | null;
        fechaFin: Date | null;
        versionDocumento: string;
        tituloDocumento: string;
        fechaEnvioInicial: Date | null;
    }[];
}>;
export declare function obtenerCampaniaCliente(empresaId: number, campaniaId: number): Promise<{
    campania: {
        nombre: string;
        origen: string;
        id: number;
        estado: import("@prisma/client").$Enums.EstadoCampaniaProteccionDatos;
        descripcion: string | null;
        fechaInicio: Date | null;
        fechaFin: Date | null;
        versionDocumento: string;
        tituloDocumento: string;
        configuracionConsentimiento: Prisma.JsonValue;
        fechaEnvioInicial: Date | null;
    };
    conteo: ConteoConsentimientosCliente;
    total: number;
    destinatarios: {
        tieneComprobante: boolean;
        nombre: string | null;
        email: string;
        empresaId: number | null;
        createdAt: Date;
        updatedAt: Date;
        solicitanteId: number | null;
        id: number;
        estado: import("@prisma/client").$Enums.EstadoConsentimientoDatos;
        empresaNombre: string | null;
        fechaEnvio: Date | null;
        fechaAperturaFormulario: Date | null;
        fechaRespuesta: Date | null;
        fechaRevocacion: Date | null;
        aceptado: boolean | null;
        versionDocumento: string;
        documentoHash: string;
        respuestaJson: Prisma.JsonValue;
    }[];
}>;
export declare function listarEventosConsentimientoCliente(empresaId: number, campaniaId: number, consentimientoId: number): Promise<{
    consentimiento: {
        id: number;
        estadoActual: import("@prisma/client").$Enums.EstadoConsentimientoDatos;
        aceptadoOriginalmente: boolean | null;
        fechaRespuesta: Date | null;
        fechaRevocacion: Date | null;
    };
    eventos: {
        ip: null;
        detalle: Record<string, unknown> | null;
        createdAt: Date;
        id: number;
        tipo: import("@prisma/client").$Enums.TipoEventoConsentimientoDatos;
        userAgent: string | null;
    }[];
}>;
export declare function obtenerDocumentoConsentimientoCliente(empresaId: number, campaniaId: number, consentimientoId: number): Promise<{
    id: number;
    tituloDocumento: string;
    versionDocumento: string;
    documentoHash: string;
    html: string;
}>;
export declare function descargarComprobanteCliente(empresaId: number, campaniaId: number, consentimientoId: number): Promise<{
    nombreArchivo: string;
    pdf: Buffer;
}>;
//# sourceMappingURL=proteccion-datos-cliente.service.d.ts.map