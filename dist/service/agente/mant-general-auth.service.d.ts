import type { Request } from "express";
export type AutenticacionMantGeneral = {
    ok: true;
    tipo: "TOKEN";
    tokenId: number;
    equipoId: number | null;
} | {
    ok: true;
    tipo: "BEARER";
} | {
    ok: false;
    status: 401;
    error: string;
    tokenRevocado: boolean;
};
export declare const MENSAJE_MANT_GENERAL_ACTUALIZAR = "Este equipo usa token propio: actualice Mant.General e ingrese un c\u00F3digo de instalaci\u00F3n del CRM.";
export declare function autenticarMantGeneral(req: Request): Promise<AutenticacionMantGeneral>;
//# sourceMappingURL=mant-general-auth.service.d.ts.map