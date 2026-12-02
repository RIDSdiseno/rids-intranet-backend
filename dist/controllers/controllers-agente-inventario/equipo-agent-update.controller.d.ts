import type { Request, Response } from "express";
export declare const TIPO_EVENTO_AGENTE_ACTUALIZADO = "AGENTE_ACTUALIZADO";
export declare const TIPO_EVENTO_AGENTE_ACTUALIZACION_FALLIDA = "AGENTE_ACTUALIZACION_FALLIDA";
export declare function manifiestoActualizacionAgente(req: Request, res: Response): Promise<void>;
export declare function descargarArchivoActualizacionAgente(req: Request, res: Response): Promise<void>;
export declare function resultadoActualizacionAgente(req: Request, res: Response): Promise<void>;
//# sourceMappingURL=equipo-agent-update.controller.d.ts.map