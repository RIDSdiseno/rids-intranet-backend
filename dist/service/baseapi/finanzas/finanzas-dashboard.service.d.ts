import { type EmpresaKey } from "../cobranza/cobranza-estado.service.js";
type MesDashboard = {
    mes: number;
    label: string;
    facturadoBruto: number;
    facturadoNeto: number;
    documentosVentas: number;
    comprasBruto: number;
    comprasNeto: number;
    documentosCompras: number;
    pagado: number;
    documentosPagados: number;
    porVencer: number;
    documentosPorVencer: number;
    vencido: number;
    documentosVencidos: number;
    recordatorios: number;
    ivaDebito: number;
    ivaCredito: number;
    ivaNoRecuperable: number;
    ivaRemanenteAnterior: number;
    ivaAPagar: number;
    ivaRemanente: number;
};
type FinanzasResumen = {
    montoFacturado: number;
    totalDocumentos: number;
    montoCompras: number;
    totalDocumentosCompras: number;
    montoPorVencer: number;
    documentosPorVencer: number;
    montoVencido: number;
    documentosVencidos: number;
    montoPagado: number;
    documentosPagados: number;
    recordatoriosEnviados: number;
    ivaDebito: number;
    ivaCredito: number;
    ivaAPagar: number;
    ivaRemanente: number;
};
export declare function obtenerDashboardFinanzas(params: {
    empresaKey: EmpresaKey;
    ano: number;
}): Promise<{
    empresa: EmpresaKey;
    ano: number;
    resumen: FinanzasResumen;
    meses: MesDashboard[];
    ultimaActualizacion: Date | null;
    mesesConCache: (string | null)[];
    mesesConCompras: (string | null)[];
    cacheUtilizado: {
        mes: string | null;
        tipo: string;
        updatedAt: Date;
    }[];
    clientes: {
        totalClientes: number;
        resumen: {
            excelente: number;
            buenPagador: number;
            irregular: number;
            riesgoMora: number;
            sinHistorial: number;
        };
        mejoresPagadores: import("./finanzas-clientes.service.js").FinanzasClientePago[];
        mayorRiesgo: import("./finanzas-clientes.service.js").FinanzasClientePago[];
        clientes: import("./finanzas-clientes.service.js").FinanzasClientePago[];
    };
}>;
export type DocumentoIvaVenta = {
    tipoDoc: number;
    folio: string;
    fecha: string;
    rut: string;
    razonSocial: string;
    exento: number;
    neto: number;
    iva: number;
    total: number;
    esNotaCredito: boolean;
};
export type DocumentoIvaCompra = {
    tipoDoc: number;
    tipoCompra: string;
    folio: string;
    fecha: string;
    rut: string;
    razonSocial: string;
    exento: number;
    neto: number;
    ivaRecuperable: number;
    ivaNoRecuperable: number;
    ivaUsoComun: number;
    total: number;
    esNotaCredito: boolean;
};
export declare function obtenerDetalleIvaMes(params: {
    empresaKey: EmpresaKey;
    ano: number;
    mes: number;
}): Promise<{
    empresa: EmpresaKey;
    ano: number;
    mes: number;
    ventas: DocumentoIvaVenta[];
    compras: DocumentoIvaCompra[];
    totales: {
        ivaDebito: number;
        netoVentas: number;
        ivaCredito: number;
        ivaNoRecuperable: number;
        ivaUsoComun: number;
        netoCompras: number;
    };
    actualizado: {
        ventas: Date | null;
        compras: Date | null;
    };
}>;
export {};
//# sourceMappingURL=finanzas-dashboard.service.d.ts.map