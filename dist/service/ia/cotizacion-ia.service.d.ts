export declare const MAX_CHARS_INDICACIONES = 1500;
export declare class CotizacionIaLimiteUsuarioError extends Error {
}
export type ItemPropuestoIa = {
    linea: number;
    tipo: "PRODUCTO" | "SERVICIO";
    origen: "CATALOGO" | "LIBRE";
    productoId: number | null;
    servicioId: number | null;
    nombre: string;
    descripcion: string;
    cantidad: number;
    /** Precio de venta unitario en CLP (catálogo o indicado por el técnico). */
    precio: number;
    precioCosto: number | null;
    porcGanancia: number | null;
    sku: string | null;
    imagen: string | null;
    tieneIVA: boolean;
    precioIndicado: boolean;
    descuentoPorcentaje: number | null;
    /** Lo que pidió el técnico para esa línea. */
    pedido: string;
    motivo: string;
};
export type ResultadoCotizacionIa = {
    items: ItemPropuestoIa[];
    descuentoGeneralPorcentaje: number | null;
    observaciones: string;
};
export declare function armarCotizacionIA(params: {
    indicaciones: string;
    usuarioId?: number | null;
}): Promise<ResultadoCotizacionIa>;
//# sourceMappingURL=cotizacion-ia.service.d.ts.map