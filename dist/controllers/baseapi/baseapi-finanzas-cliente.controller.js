// src/controllers/baseapi/baseapi-finanzas-cliente.controller.ts
import { prisma } from "../../lib/prisma.js";
import { obtenerCalculo } from "./baseapi-finanzas-cxc.controller.js";
const EMISORES = [
    { key: "rids", nombre: "RIDS" },
    { key: "econnet", nombre: "ECONNET" },
];
/** Meses hacia atrás del historial de pagadas. */
const MESES_HISTORIAL = 12;
function normalizarRut(valor) {
    return String(valor ?? "").replace(/[^0-9kK]/g, "").toUpperCase();
}
function estadoCliente(estado) {
    if (estado === "VENCIDO")
        return "VENCIDO";
    if (estado === "PENDIENTE")
        return "POR_VENCER";
    if (estado === "PAGADO")
        return "PAGADO";
    return "ANULADO";
}
function aCliente(d) {
    return {
        tipoDoc: d.tipoDoc,
        folio: d.folio,
        periodo: d.periodo,
        fechaEmision: d.fechaEmision,
        fechaVencimiento: d.fechaVencimiento,
        diasDiferencia: d.diasDiferencia,
        montoOriginal: d.montoOriginal,
        montoNotasCredito: d.montoNotasCredito,
        montoAbonado: d.montoAbonado,
        saldo: d.saldo,
        estado: estadoCliente(d.estado),
        pagadoAt: d.pagadoAt,
        notasCredito: d.notasCredito,
    };
}
/** AAAA-MM-DD de hace `meses` meses. */
function haceMeses(hoy, meses) {
    const [a, m, d] = hoy.split("-").map(Number);
    const fecha = new Date(Date.UTC(a, m - 1 - meses, d));
    return fecha.toISOString().slice(0, 10);
}
export function construirEmisor(emisor, documentos, rut, hoy) {
    const desde = haceMeses(hoy, MESES_HISTORIAL);
    const propios = documentos.filter((d) => normalizarRut(d.rutContraparte) === rut);
    const abiertos = propios
        .filter((d) => d.estado === "VENCIDO" || d.estado === "PENDIENTE")
        .sort((a, b) => (a.fechaVencimiento ?? "9999").localeCompare(b.fechaVencimiento ?? "9999") || a.folio.localeCompare(b.folio, "es", { numeric: true }));
    const cerrados = propios
        .filter((d) => {
        if (d.estado !== "PAGADO" && d.estado !== "COMPENSADO")
            return false;
        const fecha = d.pagadoAt ?? d.fechaEmision ?? "";
        return fecha >= desde;
    })
        .sort((a, b) => (b.pagadoAt ?? b.fechaEmision ?? "").localeCompare(a.pagadoAt ?? a.fechaEmision ?? ""));
    const vencidos = abiertos.filter((d) => d.estado === "VENCIDO");
    const porVencer = abiertos.filter((d) => d.estado === "PENDIENTE");
    const suma = (lista) => lista.reduce((s, d) => s + d.saldo, 0);
    const proximo = porVencer.find((d) => d.fechaVencimiento);
    const proximoVencimiento = proximo?.fechaVencimiento
        ? {
            fecha: proximo.fechaVencimiento,
            monto: suma(porVencer.filter((d) => d.fechaVencimiento === proximo.fechaVencimiento)),
        }
        : null;
    return {
        key: emisor.key,
        nombre: emisor.nombre,
        resumen: {
            totalAdeudado: suma(abiertos),
            vencido: suma(vencidos),
            porVencer: suma(porVencer),
            documentosAbiertos: abiertos.length,
            documentosVencidos: vencidos.length,
            proximoVencimiento,
            pagadoUltimos12Meses: suma(cerrados.filter((d) => d.estado === "PAGADO")),
        },
        porPagar: abiertos.map(aCliente),
        pagadas: cerrados.map(aCliente),
    };
}
export async function getEstadoCuentaCliente(req, res) {
    try {
        const empresaId = Number(req.user?.empresaId);
        if (!empresaId) {
            return res.status(403).json({ ok: false, error: "Tu usuario no tiene una empresa asociada." });
        }
        const empresa = await prisma.empresa.findUnique({
            where: { id_empresa: empresaId },
            select: { id_empresa: true, nombre: true, detalleEmpresa: { select: { rut: true } } },
        });
        if (!empresa) {
            return res.status(404).json({ ok: false, error: "Empresa no encontrada." });
        }
        const rut = normalizarRut(empresa.detalleEmpresa?.rut);
        if (rut.length < 2) {
            return res.status(400).json({ ok: false, error: "Tu empresa no tiene RUT registrado. Contacta a RIDS." });
        }
        const calculos = await Promise.all(EMISORES.map((e) => obtenerCalculo(e.key, false)));
        const hoy = calculos[0]?.data.resumen.hoy ?? new Date().toISOString().slice(0, 10);
        const respuesta = {
            empresa: { id: empresa.id_empresa, nombre: empresa.nombre, rut },
            hoy,
            generadoAt: new Date().toISOString(),
            emisores: EMISORES.map((e, i) => construirEmisor(e, calculos[i].data.documentos, rut, hoy)),
        };
        return res.json({ ok: true, data: respuesta });
    }
    catch (error) {
        console.error("[ESTADO CUENTA CLIENTE] Error:", error);
        return res.status(500).json({ ok: false, error: "No se pudo cargar el estado de cuenta." });
    }
}
//# sourceMappingURL=baseapi-finanzas-cliente.controller.js.map