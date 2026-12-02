import { type RequestHandler } from "express";
/** Texto del cuerpo: UTF-8 si es válido; si no, Windows-1252. */
export declare function decodificarBytesAgente(bytes: Uint8Array): {
    texto: string;
    windows1252: boolean;
};
/** Parser para las rutas del agente (inventory / uninstall). Mismo límite que el general. */
export declare const parserCuerpoAgente: RequestHandler[];
//# sourceMappingURL=agent-body-encoding.d.ts.map