import type { Request, Response } from "express";
export declare function getClientesCxc(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function getFichaClienteCxc(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
/** GET /cxc/clientes/:rut/avisos: receptores activos y destinatarios del «Pago recibido». */
export declare function getAvisosClienteCxc(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function patchConfigClienteCxc(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function putContactoClienteCxc(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
export declare function deleteContactoClienteCxc(req: Request, res: Response): Promise<Response<any, Record<string, any>>>;
//# sourceMappingURL=baseapi-finanzas-clientes-cxc.controller.d.ts.map