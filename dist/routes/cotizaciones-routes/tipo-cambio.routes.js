// src/routes/tipo-cambio.routes.ts
// GET /api/tipo-cambio/usd → { valor, fecha, fuente } con el dólar observado más reciente.
import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.js";
import { obtenerDolarObservado } from "../../service/tipo-cambio.service.js";
const tipoCambioRouter = Router();
tipoCambioRouter.use(requireAuth);
tipoCambioRouter.get("/usd", async (_req, res) => {
    try {
        const dolar = await obtenerDolarObservado();
        res.json(dolar);
    }
    catch (err) {
        console.error("[tipo-cambio] Sin dólar observado:", err instanceof Error ? err.message : err);
        res.status(503).json({ error: "No se pudo obtener el dólar observado. Ingresa la tasa a mano." });
    }
});
export default tipoCambioRouter;
//# sourceMappingURL=tipo-cambio.routes.js.map