// src/routes/servicios-gestioo.routes.ts
import { Router } from "express";
import { requireAuth, soloLecturaCliente } from "../middlewares/auth.js";
import {
   createServicio,
   getServicios,
   getServicioById,
   updateServicio,
   deleteServicio,
   cambiarEstadoServicio,
   verificarTipoServicio,
} from "../controllers/servicios-gestioo.controller.js";

const serviciosGestiooRouter = Router();

/* Catálogo: antes sin autenticación. Exige sesión; CLIENTE solo lectura */
serviciosGestiooRouter.use(requireAuth);
serviciosGestiooRouter.use(soloLecturaCliente);

/* ============================
   RUTAS DE POBLADO DE SERVICIOS GESTIOO
   ============================ */

// Poblar servicios desde JSON
// Poblar servicios desde JSON
// La ruta de seed fue removida porque 'seedServicios' no está exportado desde el controlador.
/* ============================
   CRUD
============================ */
serviciosGestiooRouter.post("/", createServicio);
serviciosGestiooRouter.get("/", getServicios);
serviciosGestiooRouter.get("/verificar-tipo", verificarTipoServicio);
serviciosGestiooRouter.get("/:id", getServicioById);
serviciosGestiooRouter.put("/:id", updateServicio);
serviciosGestiooRouter.patch("/:id/activo", cambiarEstadoServicio);
serviciosGestiooRouter.delete("/:id", deleteServicio);

export default serviciosGestiooRouter;
