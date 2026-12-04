// src/jobs/cron-ejecucion-diaria.ts
import { prisma } from "../lib/prisma.js";

/*
 * Una ejecución por día (Chile) para los crons diarios de avisos.
 *
 * Tanto el cron de la hora fijada como la recuperación al arrancar
 * (redeploy después de esa hora) piden el turno del día aquí. Solo el
 * primero lo obtiene, así que:
 *   - si a la hora fijada ya corrió, un redeploy posterior no envía nada;
 *   - si el servidor estaba caído a esa hora, el primer arranque del día
 *     recupera una sola vez (los siguientes redeploys ya no).
 * El INSERT … ON CONFLICT es atómico: dos procesos a la vez (deploy con
 * solapamiento) nunca obtienen el mismo día.
 */

export function diaChileHoy(): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Santiago",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
}

/** true si este proceso obtiene la ejecución de hoy; false si ya corrió hoy o falló la base. */
export async function tomarEjecucionDiaria(
    nombre: string,
    log: string,
    origen: string,
): Promise<boolean> {
    const dia = diaChileHoy();

    try {
        const filas = await prisma.$queryRaw<{ nombre: string }[]>`
            INSERT INTO "CronEjecucionDiaria" ("nombre", "dia", "ejecutadoAt")
            VALUES (${nombre}, ${dia}, (NOW() AT TIME ZONE 'UTC'))
            ON CONFLICT ("nombre") DO UPDATE
                SET "dia" = EXCLUDED."dia",
                    "ejecutadoAt" = EXCLUDED."ejecutadoAt"
                WHERE "CronEjecucionDiaria"."dia" <> EXCLUDED."dia"
            RETURNING "nombre"`;

        if (filas.length === 0) {
            console.log(`${log} Ya se ejecutó hoy (${dia}); se omite (${origen}).`);
            return false;
        }

        return true;
    } catch (error) {
        console.error(
            `${log} ❌ No se pudo registrar la ejecución del día; se omite (${origen}):`,
            error instanceof Error ? error.message : error,
        );
        return false;
    }
}