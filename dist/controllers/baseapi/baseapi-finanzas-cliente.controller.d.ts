import type { Request, Response } from "express";
import type { EmpresaKey } from "../../service/baseapi/cobranza/cobranza-estado.service.js";
import { type DocumentoCxcVista } from "./baseapi-finanzas-cxc.controller.js";
export type EstadoDocumentoCliente = "VENCIDO" | "POR_VENCER" | "PAGADO" | "ANULADO";
export type DocumentoCliente = {
    tipoDoc: string;
    folio: string;
    /** AAAA-MM del RCV: lo necesita la consulta del DTE para el PDF. */
    periodo: string;
    fechaEmision: string | null;
    fechaVencimiento: string | null;
    /** >0 días vencido, <=0 días que faltan. */
    diasDiferencia: number | null;
    montoOriginal: number;
    montoNotasCredito: number;
    montoAbonado: number;
    saldo: number;
    estado: EstadoDocumentoCliente;
    pagadoAt: string | null;
    notasCredito: string[];
};
export type EmisorEstadoCuenta = {
    key: EmpresaKey;
    nombre: string;
    resumen: {
        totalAdeudado: number;
        vencido: number;
        porVencer: number;
        documentosAbiertos: number;
        documentosVencidos: number;
        proximoVencimiento: {
            fecha: string;
            monto: number;
        } | null;
        pagadoUltimos12Meses: number;
    };
    porPagar: DocumentoCliente[];
    pagadas: DocumentoCliente[];
};
export type RespuestaEstadoCuenta = {
    empresa: {
        id: number;
        nombre: string;
        rut: string;
    };
    hoy: string;
    generadoAt: string;
    emisores: EmisorEstadoCuenta[];
};
export declare function construirEmisor(emisor: {
    key: EmpresaKey;
    nombre: string;
}, documentos: DocumentoCxcVista[], rut: string, hoy: string): EmisorEstadoCuenta;
export declare function getEstadoCuentaCliente(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
//# sourceMappingURL=baseapi-finanzas-cliente.controller.d.ts.map