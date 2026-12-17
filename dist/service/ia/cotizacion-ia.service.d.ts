export declare const MAX_CHARS_INDICACIONES = 1500;
export declare class CotizacionIaLimiteUsuarioError extends Error {
}
/** Una opción del catálogo para una línea (para el selector de la vista previa). */
export type AlternativaIa = {
    clave: string;
    tipo: "PRODUCTO" | "SERVICIO";
    productoId: number | null;
    servicioId: number | null;
    nombre: string;
    descripcion: string;
    /** Precio de venta unitario del catálogo en CLP. */
    precio: number;
    precioCosto: number | null;
    porcGanancia: number | null;
    sku: string | null;
    imagen: string | null;
    tieneIVA: boolean;
};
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
    /** Clave del catálogo elegida (null si es ítem libre). */
    clave: string | null;
    /** Rango de precio pedido para esta línea, en CLP (null si no se indicó). */
    rango: {
        min: number | null;
        max: number | null;
    } | null;
    /** Candidatos del catálogo para esta línea, para cambiar la elección en la vista previa. */
    alternativas: AlternativaIa[];
};
export type ResultadoCotizacionIa = {
    items: ItemPropuestoIa[];
    descuentoGeneralPorcentaje: number | null;
    observaciones: string;
    /** Cliente tal como lo escribió el técnico (nombre). Vacío si no lo indicó. */
    cliente: string;
    /** RUT escrito en las indicaciones (se lee del texto original: a la IA llega anonimizado). */
    clienteRut: string | null;
    /** Moneda pedida: USD solo si el texto habla de dólares; null si no lo dice. */
    moneda: "CLP" | "USD" | null;
    /** Tasa del dólar SOLO si el técnico la escribió. */
    tasaCambio: number | null;
};
export declare function armarCotizacionIA(params: {
    indicaciones: string;
    usuarioId?: number | null;
}): Promise<ResultadoCotizacionIa>;
//# sourceMappingURL=cotizacion-ia.service.d.ts.map