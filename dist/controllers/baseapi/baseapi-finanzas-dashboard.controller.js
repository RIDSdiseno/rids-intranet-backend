import { obtenerDashboardFinanzas, obtenerDetalleIvaMes, } from "../../service/baseapi/finanzas/finanzas-dashboard.service.js";
function parseEmpresa(value) {
    const empresa = String(value ??
        "")
        .trim()
        .toLowerCase();
    if (empresa !==
        "econnet" &&
        empresa !==
            "rids") {
        throw new Error("Empresa inválida. Usa empresa=econnet o empresa=rids.");
    }
    return empresa;
}
function parseAno(value) {
    const ano = Number(value);
    if (!Number.isInteger(ano) ||
        ano <
            2000 ||
        ano >
            2100) {
        throw new Error("Año inválido.");
    }
    return ano;
}
export async function getFinanzasDashboard(req, res) {
    try {
        const empresaKey = parseEmpresa(req.query
            .empresa);
        const ano = parseAno(req.query
            .ano);
        const data = await obtenerDashboardFinanzas({
            empresaKey,
            ano,
        });
        return res.json({
            ok: true,
            data,
        });
    }
    catch (error) {
        const message = error instanceof Error
            ? error.message
            : String(error);
        console.error("[FINANZAS DASHBOARD] Error:", error);
        return res
            .status(500)
            .json({
            ok: false,
            error: message,
            message,
        });
    }
}
/* GET /baseapi/finanzas/iva/detalle?empresa=rids&ano=2026&mes=11
 * Documentos de ventas y compras del mes (RCV en caché) con su IVA. */
export async function getDetalleIvaFinanzas(req, res) {
    try {
        const empresaKey = parseEmpresa(req.query.empresa);
        const ano = parseAno(req.query.ano);
        const mes = Number(req.query.mes);
        if (!Number.isInteger(mes) || mes < 1 || mes > 12) {
            return res.status(400).json({ ok: false, error: "Mes inválido." });
        }
        const data = await obtenerDetalleIvaMes({ empresaKey, ano, mes });
        return res.json({ ok: true, data });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[FINANZAS IVA DETALLE] Error:", error);
        return res.status(500).json({ ok: false, error: message, message });
    }
}
//# sourceMappingURL=baseapi-finanzas-dashboard.controller.js.map