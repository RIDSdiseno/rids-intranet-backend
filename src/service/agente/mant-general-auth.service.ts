// src/service/agente/mant-general-auth.service.ts
//
// Autenticación de RIDS-Mant.General (endpoints /equipos/equipos-mantencion/*).
//
//   - Token del equipo (x-agent-token): el MISMO token que usa el agente de inventario
//     (identidad compartida por equipo, C:\ProgramData\RIDS\identidad\). Lo entrega
//     POST /equipos/agent/registro a cambio de un código de instalación del CRM.
//     Con token, el equipo lo decide el token, no los datos del body.
//   - Bearer global (MANT_GENERAL_TOKEN): versiones antiguas del .exe. Se acepta hasta
//     MANT_GENERAL_BEARER_HASTA; el controlador además lo rechaza (403) en equipos que
//     ya tienen token cuando MANT_GENERAL_BEARER_RECHAZAR_CON_TOKEN=true.
//   - La key global del agente (x-agent-api-key) NO sirve aquí.

import type { Request } from "express";

import { autenticarAgente, corteVencido, secretoIgual } from "./agente-auth.service.js";

export type AutenticacionMantGeneral =
    | { ok: true; tipo: "TOKEN"; tokenId: number; equipoId: number | null }
    | { ok: true; tipo: "BEARER" }
    | { ok: false; status: 401; error: string; tokenRevocado: boolean };

export const MENSAJE_MANT_GENERAL_ACTUALIZAR =
    "Este equipo usa token propio: actualice Mant.General e ingrese un código de instalación del CRM.";

export async function autenticarMantGeneral(req: Request): Promise<AutenticacionMantGeneral> {
    const token = req.header("x-agent-token")?.trim();

    if (token) {
        const autenticacion = await autenticarAgente(req);

        if (!autenticacion || autenticacion.tipo !== "TOKEN") {
            return {
                ok: false,
                status: 401,
                error: "El token del equipo es inválido o fue revocado. Ingrese un código de instalación del CRM.",
                tokenRevocado: true,
            };
        }

        return { ok: true, tipo: "TOKEN", tokenId: autenticacion.tokenId, equipoId: autenticacion.equipoId };
    }

    const bearer = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();

    if (bearer && secretoIgual(process.env.MANT_GENERAL_TOKEN, bearer)) {
        if (corteVencido("MANT_GENERAL_BEARER_HASTA")) {
            return {
                ok: false,
                status: 401,
                error: "Esta versión de Mant.General ya no está autorizada. Actualícela e ingrese un código de instalación del CRM.",
                tokenRevocado: false,
            };
        }

        return { ok: true, tipo: "BEARER" };
    }

    return { ok: false, status: 401, error: "Token no autorizado.", tokenRevocado: false };
}