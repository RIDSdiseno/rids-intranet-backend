// src/server.ts
// Redeploy manual (error de red en build anterior)
import http from "http";
import app from "./app.js"; // 👈 default import (sin llaves)
import { Server as IOServer } from "socket.io";
/* ==== Carga tareas programadas (cron) al arrancar ==== */
/* ==== Puente de eventos → sockets (tiempo real) ==== */
import { bus } from "./lib/events.js";
import { startEmailReaderJob } from "./jobs/email-reader.job.js";
import { startTeamViewerCron } from "./jobs/teamviewer.cron.js";
import { startAgendaCierreCron } from "./jobs/agenda-jobs/agenda-cierre.cron.js";
import { startAgendaNotificacionesCron } from "./jobs/agenda-jobs/agenda-notificaciones.cron.js";
import { startAgendaRecordatoriosCron } from "./jobs/agenda-jobs/agenda-recordatorios.cron.js";
import { startAgendaOutlookSyncCron } from "./jobs/agenda-jobs/agenda-outlook-sync.cron.js";
import { startTicketSlaAlertsCron } from "./jobs/ticket-sla-alerts.cron.js";
import { startPendientesResumenCron } from "./jobs/pendientes-resumen.cron.js";
import { iniciarSchedulerFacturasAutomaticas, } from "./service/baseapi/facturas/factura-envio-scheduler.service.js";
import { iniciarCobranzaScheduler, } from "./service/baseapi/cobranza/cobranza-scheduler.service.js";
import { startFunnelAvisosCron } from "./jobs/funnel-avisos.cron.js";
import { startMercadoPublicoAvisosCron } from "./jobs/mercado-publico-avisos.cron.js";
import { startCorreosProgramadosCron } from "./jobs/correos-masivos-programados.cron.js";
import { iniciarTicketIA } from "./service/ia/ticket-ia.service.js";
import { prismaBase } from "./lib/prisma.js";
function parseOrigins(raw) {
    if (!raw || !raw.trim())
        return ["http://localhost:5173"];
    return raw
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
        // normaliza si te pasan solo dominio
        .map(s => (s.startsWith("http://") || s.startsWith("https://") ? s : `https://${s}`));
}
// Opcional: si quieres usar un path específico para Socket.IO (útil con proxies que reescriben paths)
const ORIGINS = parseOrigins(process.env.CORS_ORIGIN);
const SOCKET_PATH = process.env.SOCKET_IO_PATH || "/socket.io"; // opcional, por si usas proxy que reescribe paths
// Crea server HTTP sobre tu app Express
const server = http.createServer(app);
// Monta Socket.IO (para actualizaciones en vivo desde sync Google → Front)
export const io = new IOServer(server, {
    path: SOCKET_PATH,
    cors: {
        origin: ORIGINS,
        credentials: true,
        methods: ["GET", "POST"],
    },
    // Ajustes opcionales si/*  */ hay proxies agresivos / latencia
    // pingInterval: 25000,
    // pingTimeout: 60000,
});
// Conexiones (puedes agregar auth/join a rooms por empresaId, etc.)
io.on("connection", (socket) => {
    // console.log("[socket] connected:", socket.id);
    // Ejemplo: permitir que el cliente se una a una sala por empresaId
    // socket.on/*  */("join:empresa", (empresaId: number) => {
    //   if (Number.isFinite(empresaId)) socket.join(`empresa:${empresaId}`);
    // });
    socket.on("disconnect", () => {
        // console.log("[socket] disconnected:", socket.id);
    });
});
/* ==== Reenvía eventos de tu app hacia los clientes conectados ====
   Si usas rooms por empresaId, podrías hacer:
   io.to(`empresa:${payload.empresaId}`).emit("solicitante.updated", payload)
*/
bus.on("solicitante.created", (payload) => io.emit("solicitante.created", payload));
bus.on("solicitante.updated", (payload) => io.emit("solicitante.updated", payload));
// Eventos de tickets (creación, actualización, mensajes nuevos, etc.)
bus.on("ticket.created", (payload) => {
    io.emit("ticket.created", payload);
});
bus.on("ticket.updated", (payload) => {
    io.emit("ticket.updated", payload);
});
bus.on("ticket.message", (payload) => {
    io.emit("ticket.message", payload);
});
// Arranque
const PORT = Number(process.env.PORT ?? 3000);
server.listen(PORT, () => {
    console.log(`🚀 API escuchando en http://localhost:${PORT}`);
    console.log(`[ws] Socket.IO path=${SOCKET_PATH} origins=${ORIGINS.join(", ")}`);
    startTeamViewerCron();
    startAgendaCierreCron();
    startAgendaNotificacionesCron();
    startAgendaRecordatoriosCron();
    startFunnelAvisosCron();
    startMercadoPublicoAvisosCron();
    startCorreosProgramadosCron();
    startPendientesResumenCron();
    startAgendaOutlookSyncCron();
    startTicketSlaAlertsCron();
    iniciarSchedulerFacturasAutomaticas();
    iniciarCobranzaScheduler();
    iniciarTicketIA();
    // 🆕 Iniciar job de emails
    if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
        startEmailReaderJob();
    }
    else {
        console.warn('⚠️  Email job NO iniciado. Configura EMAIL_USER y EMAIL_PASSWORD en .env');
    }
});
// Graceful shutdown (Ctrl+C / plataforma)
let shuttingDown = false;
const closeSocketIo = () => new Promise((resolve) => {
    io.close(() => resolve());
});
const closeHttpServer = () => new Promise((resolve, reject) => {
    if (!server.listening) {
        resolve();
        return;
    }
    server.close((err) => {
        if (err)
            reject(err);
        else
            resolve();
    });
});
const shutdown = async (signal) => {
    if (shuttingDown)
        return;
    shuttingDown = true;
    console.log(`\n${signal} recibido. Cerrando…`);
    const forceExitTimer = setTimeout(() => {
        console.error("Tiempo de cierre agotado. Terminando proceso.");
        process.exit(1);
    }, 10_000);
    forceExitTimer.unref();
    try {
        await closeSocketIo();
        await closeHttpServer();
        await prismaBase.$disconnect();
        clearTimeout(forceExitTimer);
        console.log("✅ Servidor y Prisma cerrados correctamente");
        process.exit(0);
    }
    catch (err) {
        clearTimeout(forceExitTimer);
        console.error("Error al cerrar el servidor:", err);
        process.exit(1);
    }
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
// (Opcional) para loguear problemas no capturados:
process.on("unhandledRejection", (e) => console.error("[unhandledRejection]", e));
process.on("uncaughtException", (e) => console.error("[uncaughtException]", e));
//# sourceMappingURL=server.js.map