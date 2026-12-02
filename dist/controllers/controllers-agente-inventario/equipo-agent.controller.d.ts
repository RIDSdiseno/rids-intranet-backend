import type { Request, Response } from "express";
export declare function cleanString(value: unknown): string | null;
export declare function esBateriaDeUps(nombre: unknown, fabricante: unknown): boolean;
export declare function esIdentificadorGenerico(value: string | null | undefined): boolean;
export declare function validateAgentApiKey(req: Request): boolean;
export declare function receiveEquipoAgentInventory(req: Request, res: Response): Promise<void>;
export declare function listEquiposAgent(req: Request, res: Response): Promise<void>;
export declare function getEquipoAgentById(req: Request, res: Response): Promise<void>;
//# sourceMappingURL=equipo-agent.controller.d.ts.map