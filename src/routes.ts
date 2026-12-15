// src/routes.ts
import { Router } from "express";

/* ===================== Core de la app ===================== */
import { authRouter } from "./routes/auth.routes.js";
// Ejemplo en tu archivo de rutas
import { solicitantesRouter } from "./routes/solicitantes.routes.js";
import { visitasRouter } from "./routes/visitas.routes.js";
import { equiposRouter } from "./routes/equipos.routes.js";
import equipoAdicionalRoutes from "./routes/equipos-adicionales/equipo-adicional.routes.js";
import { clientesRouter } from "./routes/clientes.routes.js";
import reportesRouter from "./routes/reportes-routes/reportes.routes.js";
import { detalleEmpresaRouter } from "./routes/routes-empresas/detalle-empresa.routes.js";
import { empresasRouter } from "./routes/routes-empresas/empresas.routes.js";
import { gruposEmpresaRouter } from "./routes/routes-empresas/grupos-empresa.routes.js";
import { portalClienteRouter } from "./routes/routes-empresas/portal-cliente.routes.js";
import empresaLogoRouter from "./routes/routes-empresas/empresa-logo.routes.js";
import mantencionesRemotasRouter from "./routes/mantencionesRemotas.routes.js";

import fichaEmpresasRouter from "./routes/routes-empresas/ficha-empresas.routes.js";

// Maintenance / Jobs
import solicitantesMaintenanceRouter from "./routes/solicitantesMaintenance.routes.js";

// Reportes e Inventario export
import inventarioRoutes from "./routes/inventario.routes.js";
import reportesUploadRouter from "./routes/reportes-routes/reportes-upload.routes.js";

/* ===================== GESTIOO ===================== */
import entidadesRouter from "./routes/entidades.routes.js";
import productosGestiooRouter from "./routes/productos-gestioo.routes.js";
import tipoCambioRouter from "./routes/cotizaciones-routes/tipo-cambio.routes.js";
import serviciosGestiooRouter from "./routes/servicios-gestioo.routes.js";
import marcasGestiooRouter from "./routes/marcas-gestioo.routes.js";
import modelosGestiooRouter from "./routes/modelos-gestioo.routes.js"; // <- si tu archivo real es modelos.routes.js, ajusta
import detalleTrabajoGestiooRouter from "./routes/detalle-trabajo-gestioo.routes.js";
import cotizacionesRouter from "./routes/cotizaciones-routes/cotizaciones.routes.js";
import cotizacionesMasivasRouter from "./routes/cotizaciones-routes/cotizaciones-masivas.routes.js";

/* ===================== FUNNEL COMERCIAL — OPORTUNIDADES ===================== */
import oportunidadesRouter from "./routes/oportunidades-routes/oportunidades.routes.js";
import mercadoPublicoRouter from "./routes/oportunidades-routes/mercado-publico.routes.js";


import tecnicosRouter from "./routes/tecnicos.routes.js";

/* ===================== Freshdesk ===================== */
import { fdRouter } from "./routes/fd.js";
import { fdWebhookRouter } from "./routes/fd.webhook.js";
import ticketsApiRouter from "./routes/tickets.routes.js";

import { syncAccess, } from "./middlewares/internal-api-key.js";

/* ===================== Google Sync ===================== */
import syncGoogleRouter from "./routes/syncGoogle.routes.js";

/* ===================== Microsoft Sync ===================== */
import { msSyncRouter } from "./routes/msSync.js";

/* ===================== Debug ===================== */
import { debugRouter } from "./routes/debug.js";

/* ===================== Whatchimp ===================== */
import whatchimpRouter from "./routes/whatchimp.routes.js";

/* ===================== CLOUDINARY ===================== */
import uploadRoutes from "./routes/upload-imagenes.routes.js";

/* ===================== HELP DESK RIDS ===================== */
import ticketeraRouter from "./routes/ticketera-routes/ticketera.routes.js";

/* ===================== HISTORIAL DE CAMBIOS ===================== */
import auditRouter from "./routes/historial-cambios-routes/audit.routes.js";

/* ===================== TEAMVIEWER ===================== */
import teamviewerRouter from "./routes/teamviewer-routes/teamviewer.routes.js";

/* ===================== IA INVENTARIO ===================== */
import iaInventarioRouter from "./routes/ia-intranet-routes/ia-inventario.routes.js";
import iaReportesRouter from "./routes/ia-intranet-routes/ia-reportes.routes.js";
import iaRecomendacionesRouter from "./routes/ia-intranet-routes/ia-recomendaciones.routes.js";

/* ===================== AGENDA AUTOMATIZADA ===================== */
import { agendaRouter } from "./routes/agenda.routes.js";

/* ===================== CORREO ===================== */
import correosMasivosRouter from "./routes/correos-masivos.routes.js";

/* ===================== Clientes ===================== */
import clientesExtRouter from "./routes/clientes-routes/clientes.routes.js";

/* ===================== BaseAPI RCV ===================== */
import baseApiRcvRoutes from "./routes/baseapi-routes/baseapi-rcv.routes.js";

import baseApiDteRoutes from "./routes/baseapi-routes/baseapi-dte.routes.js";

import baseApiCobranzaAutomaticoRoutes from "./routes/baseapi-routes/baseapi-cobranza-automatico.routes.js";

import baseApiFacturaEnvioAutomaticoRoutes from "./routes/baseapi-routes/baseapi-factura-envio-automatico.routes.js";

import receptoresFacturacionRoutes from "./routes/baseapi-routes/facturas/factura-receptores.routes.js";

import receptoresCobranzaRoutes from "./routes/baseapi-routes/cobranza/cobranza-receptores.routes.js";

import baseApiFinanzasDashboardRoutes from "./routes/baseapi-routes/baseapi-finanzas-dashboard.routes.js";

/* ===================== Manuales y Tutoriales ===================== */
import manualesTutorialesRouter from "./routes/manuales-tutoriales.routes.js";

/* ===================== Bitacora Tecnico ===================== */
import bitacoraTecnicoRoutes from "./routes/bitacora-routes/bitacora-tecnico.routes.js";

/* ===================== Ubicaciones Tecnicos ===================== */
import ubicacionesRouter from "./routes/ubicaciones.routes.js";

/* ===================== Entregas (comprobantes) ===================== */
import entregasRouter from "./routes/entregas.routes.js";

/* ===================== Mapa: Agendas ===================== */
import mapaAgendasRouter from "./routes/mapa-agendas.routes.js";

import equipoAgentRoutes from "./routes/agente-inventario-routes/equipo-agent.routes.js";

import equiposMantencionRoutes from "./routes/equipos-mantencion-routes/equipo-mantencion.routes.js";

/* ===================== Recordatorios ===================== */
import recordatoriosRouter from "./routes/recordatorios.routes.js";

/* ===================== RUTAS INTERNAS ===================== */
import mobileTallerRoutes from "./routes/internal-routes/mobile-taller.routes.js";
import mobileBitacoraRoutes from "./routes/internal-routes/mobile-bitacora.routes.js";

/* ===================== PROTECCIÓN DE DATOS ===================== */
import proteccionDatosPublicoRouter from "./routes/proteccion-datos/proteccion-datos-publico.routes.js";
import proteccionDatosRouter from "./routes/proteccion-datos/proteccion-datos.routes.js";
import proteccionDatosClienteRouter from "./routes/proteccion-datos/proteccion-datos-cliente.routes.js";

import leypdRouter from "./routes/routes-leypd/leypd.routes.js";
import leypdPublicoRouter from "./routes/routes-leypd/leypd-publico.routes.js";

/* ========================================================= */
import { auth, onlyOwnEmpresa } from "./middlewares/auth.js";

import {
    limitePublicoPorEnlace,
    limitePublicoPorIp,
} from "./middlewares/rate-limit-publico.js";

export const api = Router();

api.use("/equipos/equipos-mantencion", equiposMantencionRoutes);

api.use("/equipos/agent", equipoAgentRoutes);

/* ===================== Whatchimp ===================== */

api.use(whatchimpRouter);

/* =====================================================
   PROTECCIÓN DE DATOS — RUTAS PÚBLICAS
   ===================================================== */

/*
 * IMPORTANTE:
 *
 * Esta ruta DEBE montarse antes de:
 *
 * api.use(auth(false));
 * api.use(onlyOwnEmpresa());
 *
 * El token individual actúa como credencial
 * para el formulario público.
 */
api.use(
    "/proteccion-datos/publico",
    limitePublicoPorIp,
    limitePublicoPorEnlace,
    proteccionDatosPublicoRouter,
);

api.use(
    "/public/leypd",
    limitePublicoPorIp,
    limitePublicoPorEnlace,
    leypdPublicoRouter,
);

api.use(auth(false));
api.use(onlyOwnEmpresa());

/* ===================== App Core ===================== */
api.use("/auth", authRouter);
api.use("/solicitantes", solicitantesRouter);
api.use("/agenda", agendaRouter);
api.use("/manuales-tutoriales", manualesTutorialesRouter);
api.use("/bitacora-tecnico", bitacoraTecnicoRoutes);
api.use("/ubicaciones", ubicacionesRouter);
api.use("/mapa", mapaAgendasRouter);
api.use("/entregas", entregasRouter);
api.use("/recordatorios", recordatoriosRouter);

// Maintenance de solicitantes
// Tu router define: POST /solicitantes/cleanup/no-cuenta
// Entonces se monta sin prefijo extra para que quede: POST /api/solicitantes/cleanup/no-cuenta
api.use(solicitantesMaintenanceRouter);

api.use("/visitas", visitasRouter);
api.use("/equipos", equiposRouter);
api.use("/equipos-adicionales", equipoAdicionalRoutes);
api.use("/clientes", clientesRouter);
api.use("/detalle-empresa", detalleEmpresaRouter);
api.use("/empresas", empresasRouter);
api.use("/grupos-empresa", gruposEmpresaRouter);
api.use("/portal", portalClienteRouter);
api.use("/ficha-empresa", fichaEmpresasRouter);
api.use("/empresas-logo", empresaLogoRouter);
api.use("/mantenciones-remotas", mantencionesRemotasRouter);

api.use("/tecnicos", tecnicosRouter);

// Reportes e Inventario
api.use("/inventario", inventarioRoutes);
api.use("/reportes-upload", reportesUploadRouter);

/* ===================== Freshdesk ===================== */
// Rutas generales de Freshdesk (/api/fd/*)
api.use("/fd", fdRouter);
// Webhook de Freshdesk (p.ej. POST /api/fd/webhook)
api.use("/fd", fdWebhookRouter);
// API de tickets (/api/tickets/*)      
api.use("/tickets", ticketsApiRouter);

/* ===================== HELP DESK RIDS ===================== */
api.use("/helpdesk/tickets", ticketeraRouter);

/* ===================== GESTIOO ===================== */
api.use("/entidades", entidadesRouter);
api.use("/productos-gestioo", productosGestiooRouter);
api.use("/tipo-cambio", tipoCambioRouter);
api.use("/servicios-gestioo", serviciosGestiooRouter);
api.use("/marcas-gestioo", marcasGestiooRouter);
api.use("/modelos", modelosGestiooRouter);
api.use("/detalle-trabajo-gestioo", detalleTrabajoGestiooRouter);
api.use("/cotizaciones", cotizacionesRouter);
api.use("/cotizaciones-masivas", cotizacionesMasivasRouter);

/* ===================== FUNNEL COMERCIAL — OPORTUNIDADES ===================== */
api.use("/oportunidades", oportunidadesRouter);

api.use("/mercado-publico", mercadoPublicoRouter);

/* ===================== Integraciones ===================== */

/*
 * syncAccess debe ejecutarse SOLAMENTE
 * para las rutas de sincronización.
 *
 * No debe bloquear otras rutas del API
 * como:
 *
 * /baseapi/rcv/*
 * /cotizaciones/*
 * /detalle-trabajo-gestioo/*
 * etc.
 */

api.use(
    (
        req,
        res,
        next
    ) => {

        const path =
            req.path
                .toLowerCase();


        const esRutaSync =
            path.startsWith(
                "/sync/google"
            ) ||
            path.startsWith(
                "/sync/microsoft"
            );


        if (
            !esRutaSync
        ) {
            next();
            return;
        }


        syncAccess(
            req,
            res,
            next
        );
    }
);

/*
 * Los routers mantienen exactamente
 * sus rutas actuales.
 */

api.use(syncGoogleRouter);

api.use(msSyncRouter);

/* ===================== Reportes ===================== */
api.use("/reportes", reportesRouter);

/* ===================== Debug ===================== */
api.use("/debug", debugRouter);

/* ===================== CLOUDINARY ===================== */
api.use("/upload-imagenes", uploadRoutes);

/* ===================== HISTORIAL DE CAMBIOS ===================== */
api.use("/audit", auditRouter);

/* ===================== TEAMVIEWER ===================== */
api.use("/teamviewer", teamviewerRouter);

/* ===================== IA INVENTARIO ===================== */
api.use("/ia-inventario", iaInventarioRouter);
api.use("/ia-reportes", iaReportesRouter);
api.use("/ia-recomendaciones", iaRecomendacionesRouter);

/* ===================== CORREO ===================== */
api.use("/correo", correosMasivosRouter);

/* ===================== Clientes ===================== */
api.use("/clientes-ext", clientesExtRouter);

/* ===================== BaseAPI RCV ===================== */
api.use("/baseapi/rcv", baseApiRcvRoutes);
api.use("/baseapi/dte", baseApiDteRoutes);
api.use("/baseapi/cobranza/automatizacion", baseApiCobranzaAutomaticoRoutes);

api.use("/baseapi/facturas/automatizacion", baseApiFacturaEnvioAutomaticoRoutes);
api.use("/baseapi/facturas/receptores", receptoresFacturacionRoutes);
api.use("/baseapi/cobranza/receptores", receptoresCobranzaRoutes);

api.use("/baseapi/finanzas", baseApiFinanzasDashboardRoutes);

/* ===================== RUTAS INTERNAS ===================== */

api.use("/internal/mobile/taller", syncAccess, mobileTallerRoutes);
api.use("/internal/mobile/bitacora", syncAccess, mobileBitacoraRoutes);

/* ===================== PROTECCIÓN DE DATOS ===================== */

/* Portal cliente (solo CLIENTE): antes de "/proteccion-datos", que exige rol interno a todo lo que cuelga de él */
api.use("/proteccion-datos/cliente", proteccionDatosClienteRouter);

api.use("/proteccion-datos", proteccionDatosRouter,);

api.use("/leypd", leypdRouter);

/* ===================== Export ===================== */
export default api;
