import type { EmpresaKey } from "../cobranza/cobranza-estado.service.js";
export type TipoEnvioCxc = "factura" | "recordatorio";
export type ModoEnvioCxc = {
    /** PRUEBA: todo llega a la casilla de pruebas · REAL: llega al cliente · BLOQUEADO: no hay configuración. */
    modo: "PRUEBA" | "REAL" | "BLOQUEADO";
    /** Casilla de pruebas enmascarada (solo en modo PRUEBA). */
    destinoPrueba: string | null;
    variables: string;
};
/** Datos del documento que vienen del cálculo de cuentas por cobrar (nunca del cliente HTTP). */
export type DocumentoEnvioCxc = {
    tipoDoc: string;
    folio: string;
    rutContraparte: string;
    razonSocial: string | null;
    periodo: string;
    fechaEmision: string | null;
    montoOriginal: number;
    saldo: number;
    estado: "PAGADO" | "PENDIENTE" | "VENCIDO" | "COMPENSADO";
    fechaVencimiento: string | null;
    diasDiferencia: number | null;
};
export type ContactoEnvioCxc = {
    email: string;
    nombre: string | null;
    principal: boolean;
    /** recibeFacturas / recibeCobranza del contacto: se marca por defecto. */
    habilitado: boolean;
};
export type HistorialEnvioCxc = {
    email: string;
    estado: string;
    automatico: boolean;
    tipoRecordatorio: string | null;
    enviadoAt: string | null;
    actualizadoAt: string;
    error: string | null;
};
export type OpcionesEnvioCxc = {
    tipo: TipoEnvioCxc;
    modo: ModoEnvioCxc;
    receptor: {
        configurado: boolean;
        activo: boolean;
        /** recibeFacturas / recibeCobranza del receptor (envío automático). */
        recibeAutomatico: boolean;
    };
    contactos: ContactoEnvioCxc[];
    historial: HistorialEnvioCxc[];
};
export type ResultadoEnvioCxc = {
    tipo: TipoEnvioCxc;
    modo: ModoEnvioCxc["modo"];
    enviados: number;
    errores: number;
    resultados: Array<{
        email: string;
        ok: boolean;
        registrado: boolean;
        error: string | null;
    }>;
};
/** Error de validación: el controlador lo responde como 400. */
export declare class EnvioCxcError extends Error {
}
/** Replica la prioridad de las plantillas: casilla de prueba > envío real habilitado > bloqueado. */
export declare function modoEnvioCxc(tipo: TipoEnvioCxc): ModoEnvioCxc;
export declare function obtenerOpcionesEnvioCxc(params: {
    tipo: TipoEnvioCxc;
    empresaKey: EmpresaKey;
    documento: DocumentoEnvioCxc;
}): Promise<OpcionesEnvioCxc>;
export declare function enviarDocumentoCxc(params: {
    tipo: TipoEnvioCxc;
    empresaKey: EmpresaKey;
    documento: DocumentoEnvioCxc;
    emails: string[];
    usuario: string;
}): Promise<ResultadoEnvioCxc>;
export declare const MAX_DOCUMENTOS_MASIVO = 50;
export type ResultadoEnvioMasivoCxc = {
    tipo: TipoEnvioCxc;
    modo: ModoEnvioCxc["modo"];
    documentos: number;
    /** Correos que salieron bien. */
    enviados: number;
    errores: number;
    /** documento = "33-123" (reenvío) o null (recordatorio consolidado: un correo con todas). */
    resultados: Array<{
        documento: string | null;
        email: string;
        ok: boolean;
        registrado: boolean;
        error: string | null;
    }>;
    /** Facturas que no se enviaron (DTE no válido, sin datos, etc.). */
    omitidos: Array<{
        documento: string;
        motivo: string;
    }>;
    /** Documentos cuyo PDF no se adjuntó al consolidado (tope o error). */
    sinAdjunto: string[];
};
export type ContactosEnvioCxc = Omit<OpcionesEnvioCxc, "historial">;
/** Contactos del cliente para un envío masivo (no depende de una factura). */
export declare function obtenerContactosEnvioCxc(params: {
    tipo: TipoEnvioCxc;
    rutContraparte: string;
}): Promise<ContactosEnvioCxc>;
export declare function enviarDocumentosCxcMasivo(params: {
    tipo: TipoEnvioCxc;
    empresaKey: EmpresaKey;
    documentos: DocumentoEnvioCxc[];
    emails: string[];
    usuario: string;
}): Promise<ResultadoEnvioMasivoCxc>;
//# sourceMappingURL=cxc-envios.service.d.ts.map