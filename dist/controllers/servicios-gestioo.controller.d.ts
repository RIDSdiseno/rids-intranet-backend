import type { Request, Response } from "express";
export declare function getServicios(_req: Request, res: Response): Promise<void>;
export declare function getServicioById(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function createServicio(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function updateServicio(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function cambiarEstadoServicio(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function deleteServicio(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
//# sourceMappingURL=servicios-gestioo.controller.d.ts.map