import type { Request, Response } from "express";
export declare function listEquipos(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function createEquipo(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function getEquipoById(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function updateEquipo(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function deleteEquipo(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function confirmarSolicitanteEquipo(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function getEquiposByEmpresa(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function reassignEquipos(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function getEquipoHistorial(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function recalcularAnioPcEquipos(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
//# sourceMappingURL=equipos.controller.d.ts.map