export type FuenteDolar = "BCCH" | "MINDICADOR";
export interface DolarObservado {
    valor: number;
    fecha: string;
    fuente: FuenteDolar;
}
/** Dólar observado más reciente (con caché de 1 hora). Lanza error si ninguna fuente responde. */
export declare function obtenerDolarObservado(): Promise<DolarObservado>;
//# sourceMappingURL=tipo-cambio.service.d.ts.map