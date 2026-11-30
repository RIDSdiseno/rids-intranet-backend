// src/service/equipos/estado-agente.service.ts
//
// Estado del agente de inventario que se muestra al usuario (ficha del equipo,
// listado de Equipos). Usa el mismo criterio que el dashboard de agentes:
//   - DESINSTALADO: el desinstalador avisó al CRM (estadoAgente guardado).
//   - SIN_AGENTE:   nunca envió inventario (sin lastSeenAt).
//   - SIN_CONEXION: no reporta hace más de AGENT_OFFLINE_AFTER_HOURS o, si no
//                   está definida, del intervalo de envío + 7 días (336 h con 7 días).
//   - ACTIVO (o ADVERTENCIA / CRITICO si así está guardado).
// El receptor vuelve a guardar ACTIVO en cada envío, así que un agente
// reinstalado deja de verse como desinstalado sin hacer nada más.

import { intervaloEnvioDias } from "../agente/agente-update.service.js";

export type EstadoAgenteEfectivo =
    | "ACTIVO"
    | "SIN_CONEXION"
    | "SIN_AGENTE"
    | "DESINSTALADO"
    | "ADVERTENCIA"
    | "CRITICO";

/*
 * Mismo umbral y misma validación que el dashboard de agentes.
 * Por defecto: intervalo de envío (AGENT_INTERVALO_ENVIO_DIAS, 7 días) + 1 semana
 * de margen. AGENT_OFFLINE_AFTER_HOURS, si está definida, tiene prioridad.
 */
export function horasSinConexionAgente(): number {
    const valor = Number(process.env.AGENT_OFFLINE_AFTER_HOURS);

    return Number.isFinite(valor) && valor > 0
        ? valor
        : (intervaloEnvioDias() + 7) * 24;
}

export function estadoAgenteEfectivo(
    estadoGuardado: string | null | undefined,
    lastSeenAt: Date | string | null | undefined,
    horasSinConexion: number = horasSinConexionAgente()
): EstadoAgenteEfectivo {
    if (estadoGuardado === "DESINSTALADO") {
        return "DESINSTALADO";
    }

    if (!lastSeenAt) {
        return "SIN_AGENTE";
    }

    const ultimaConexion = new Date(lastSeenAt).getTime();

    if (
        !Number.isFinite(ultimaConexion) ||
        Date.now() - ultimaConexion > horasSinConexion * 60 * 60 * 1000
    ) {
        return "SIN_CONEXION";
    }

    if (estadoGuardado === "ADVERTENCIA" || estadoGuardado === "CRITICO") {
        return estadoGuardado;
    }

    return "ACTIVO";
}