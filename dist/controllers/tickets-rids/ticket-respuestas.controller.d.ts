import type { Request, Response } from "express";
export declare const MAX_CHARS_TITULO_RESPUESTA = 120;
export declare const MAX_CHARS_CATEGORIA_RESPUESTA = 60;
export declare const MAX_CHARS_TEXTO_RESPUESTA = 4000;
export declare function listarRespuestasPredefinidas(_req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function crearRespuestaPredefinida(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function editarRespuestaPredefinida(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function eliminarRespuestaPredefinida(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function usoRespuestaPredefinida(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
//# sourceMappingURL=ticket-respuestas.controller.d.ts.map