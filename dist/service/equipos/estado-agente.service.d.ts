export type EstadoAgenteEfectivo = "ACTIVO" | "SIN_CONEXION" | "SIN_AGENTE" | "DESINSTALADO" | "ADVERTENCIA" | "CRITICO";
export declare function horasSinConexionAgente(): number;
export declare function estadoAgenteEfectivo(estadoGuardado: string | null | undefined, lastSeenAt: Date | string | null | undefined, horasSinConexion?: number): EstadoAgenteEfectivo;
//# sourceMappingURL=estado-agente.service.d.ts.map