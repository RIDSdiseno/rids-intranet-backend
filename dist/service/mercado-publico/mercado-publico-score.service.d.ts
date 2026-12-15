import type { NivelAfinidadMercadoPublico } from "@prisma/client";
/** Puntos por región. Sin región o no reconocida → 0 (no premia ni castiga). */
export declare function puntosUbicacionMercadoPublico(region?: string | null): {
    puntos: number;
    etiqueta: string | null;
};
export declare function calcularScoreMercadoPublico({ nombre, descripcion, items, montoEstimado, fechaCierre, region, }: {
    nombre?: string | null;
    descripcion?: string | null;
    items?: Array<{
        nombre?: string | null;
        descripcion?: string | null;
        categoria?: string | null;
    }>;
    montoEstimado?: number | null;
    fechaCierre?: Date | null;
    /** RegionUnidad del comprador. */
    region?: string | null;
}): {
    score: number;
    scoreAfinidad: number;
    scoreComercial: number;
    scoreUbicacion: number;
    tieneAfinidadTecnica: boolean;
    nivel: NivelAfinidadMercadoPublico;
    coincidencias: never[];
} | {
    score: number;
    scoreAfinidad: number;
    scoreComercial: number;
    scoreUbicacion: number;
    tieneAfinidadTecnica: true;
    nivel: import("@prisma/client").$Enums.NivelAfinidadMercadoPublico;
    coincidencias: string[];
};
//# sourceMappingURL=mercado-publico-score.service.d.ts.map