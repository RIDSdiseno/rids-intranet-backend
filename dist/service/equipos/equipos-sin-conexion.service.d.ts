export type EquipoSinConexion = {
    id: number;
    hostname: string | null;
    serial: string | null;
    marca: string | null;
    modelo: string | null;
    tipo: string;
    estado: string;
    empresaId: number | null;
    empresaNombre: string;
    usuarioActual: string | null;
    agenteVersion: string | null;
    lastSeenAt: Date;
    /** Días completos desde el último reporte. */
    dias: number;
};
/** Días sin reportar desde los que se avisa (AGENTE_AVISO_DIAS_SIN_CONEXION, 30 por defecto). */
export declare function diasAvisoSinConexion(): number;
/** IDs de empresa que no se avisan (AGENTE_AVISO_EMPRESAS_EXCLUIDAS="12,34"). */
export declare function empresasExcluidasAvisoAgente(): number[];
export declare function obtenerEquiposSinConexion(): Promise<EquipoSinConexion[]>;
//# sourceMappingURL=equipos-sin-conexion.service.d.ts.map