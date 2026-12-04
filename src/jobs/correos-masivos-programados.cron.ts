// src/jobs/correos-masivos-programados.cron.ts
import cron from "node-cron";

import {
    procesarCorreosProgramados,
} from "../service/correos-masivos/correos-masivos-programados.service.js";

const LOG =
    "[CORREOS PROGRAMADOS]";

/** Cada minuto. */
const EXPRESION =
    "* * * * *";

/*
 * Envía los correos masivos programados que ya vencieron.
 *
 * CORREOS_PROGRAMADOS_CRON:
 *   (sin definir) -> activo, cada minuto
 *   "false"       -> desactivado (usar en local: el .env apunta a producción)
 *
 * Si el servidor estaba apagado a la hora programada, el envío sale en la
 * primera revisión después de arrancar. La toma es atómica en la base, así
 * que dos procesos no envían el mismo correo.
 */
export function startCorreosProgramadosCron() {

    if (
        process.env
            .CORREOS_PROGRAMADOS_CRON
            ?.trim()
            .toLowerCase() ===
        "false"
    ) {
        console.log(
            `${LOG} Cron desactivado (CORREOS_PROGRAMADOS_CRON=false).`,
        );

        return;
    }

    let ejecutando =
        false;

    cron.schedule(
        EXPRESION,
        async () => {
            if (
                ejecutando
            ) {
                return;
            }

            ejecutando =
                true;

            try {
                const r =
                    await procesarCorreosProgramados();

                if (
                    r.procesados > 0 ||
                    r.interrumpidos > 0
                ) {
                    console.log(
                        LOG,
                        r,
                    );
                }
            } catch (
            error
            ) {
                console.error(
                    `${LOG} ❌ Error:`,
                    error instanceof Error
                        ? error.message
                        : error,
                );
            } finally {
                ejecutando =
                    false;
            }
        },
        {
            timezone:
                "America/Santiago",
        },
    );

    console.log(
        `${LOG} Programado: cada minuto (America/Santiago)`,
    );
}