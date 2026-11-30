// src/controllers/baseapi/baseapi-finanzas-cliente.controller.ts

/* =========================================================
   ESTADO DE CUENTA DEL CLIENTE (portal cliente)

   GET /baseapi/finanzas/cliente/estado-cuenta     (solo rol CLIENTE)

   - La empresa sale del token (o de X-Empresa-Id si el usuario tiene
     grupo: auth() ya deja req.user.empresaId en la empresa elegida).
   - Se filtra por el RUT de esa empresa (DetalleEmpresa.rut), en las dos
     emisoras (RIDS y ECONNET), sobre el mismo cálculo del núcleo CxC que
     usa Finanzas (caché de 5 min compartida).
   - Solo datos que el cliente puede ver: sin forma de pago, sin origen
     del vencimiento, sin contactos ni recordatorios internos.
   ========================================================= */

import type { Request, Response } from "express";

import { prisma } from "../../lib/prisma.js";
import type { EmpresaKey } from "../../service/baseapi/cobranza/cobranza-estado.service.js";
import { obtenerCalculo, type DocumentoCxcVista } from "./baseapi-finanzas-cxc.controller.js";

const EMISORES: Array<{ key: EmpresaKey; nombre: string }> = [
    { key: "rids", nombre: "RIDS" },
    { key: "econnet", nombre: "ECONNET" },
];

/** Meses hacia atrás del historial de pagadas. */
const MESES_HISTORIAL = 12;

export type EstadoDocumentoCliente = "VENCIDO" | "POR_VENCER" | "PAGADO" | "ANULADO";

export type DocumentoCliente = {
    tipoDoc: string;
    folio: string;
    /** AAAA-MM del RCV: lo necesita la consulta del DTE para el PDF. */
    periodo: string;
    fechaEmision: string | null;
    fechaVencimiento: string | null;
    /** >0 días vencido, <=0 días que faltan. */
    diasDiferencia: number | null;
    montoOriginal: number;
    montoNotasCredito: number;
    montoAbonado: number;
    saldo: number;
    estado: EstadoDocumentoCliente;
    pagadoAt: string | null;
    notasCredito: string[];
};

export type EmisorEstadoCuenta = {
    key: EmpresaKey;
    nombre: string;
    resumen: {
        totalAdeudado: number;
        vencido: number;
        porVencer: number;
        documentosAbiertos: number;
        documentosVencidos: number;
        proximoVencimiento: { fecha: string; monto: number } | null;
        pagadoUltimos12Meses: number;
    };
    porPagar: DocumentoCliente[];
    pagadas: DocumentoCliente[];
};

export type RespuestaEstadoCuenta = {
    empresa: { id: number; nombre: string; rut: string };
    hoy: string;
    generadoAt: string;
    emisores: EmisorEstadoCuenta[];
};

function normalizarRut(valor: unknown): string {
    return String(valor ?? "").replace(/[^0-9kK]/g, "").toUpperCase();
}

function estadoCliente(estado: DocumentoCxcVista["estado"]): EstadoDocumentoCliente {
    if (estado === "VENCIDO") return "VENCIDO";
    if (estado === "PENDIENTE") return "POR_VENCER";
    if (estado === "PAGADO") return "PAGADO";
    return "ANULADO";
}

function aCliente(d: DocumentoCxcVista): DocumentoCliente {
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
function haceMeses(hoy: string, meses: number): string {
    const [a, m, d] = hoy.split("-").map(Number);
    const fecha = new Date(Date.UTC(a!, m! - 1 - meses, d!));
    return fecha.toISOString().slice(0, 10);
}

export function construirEmisor(
    emisor: { key: EmpresaKey; nombre: string },
    documentos: DocumentoCxcVista[],
    rut: string,
    hoy: string,
): EmisorEstadoCuenta {
    const desde = haceMeses(hoy, MESES_HISTORIAL);
    const propios = documentos.filter((d) => normalizarRut(d.rutContraparte) === rut);

    const abiertos = propios
        .filter((d) => d.estado === "VENCIDO" || d.estado === "PENDIENTE")
        .sort((a, b) => (a.fechaVencimiento ?? "9999").localeCompare(b.fechaVencimiento ?? "9999") || a.folio.localeCompare(b.folio, "es", { numeric: true }));

    const cerrados = propios
        .filter((d) => {
            if (d.estado !== "PAGADO" && d.estado !== "COMPENSADO") return false;
            const fecha = d.pagadoAt ?? d.fechaEmision ?? "";
            return fecha >= desde;
        })
        .sort((a, b) => (b.pagadoAt ?? b.fechaEmision ?? "").localeCompare(a.pagadoAt ?? a.fechaEmision ?? ""));

    const vencidos = abiertos.filter((d) => d.estado === "VENCIDO");
    const porVencer = abiertos.filter((d) => d.estado === "PENDIENTE");
    const suma = (lista: DocumentoCxcVista[]) => lista.reduce((s, d) => s + d.saldo, 0);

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

export async function getEstadoCuentaCliente(req: Request, res: Response) {
    try {
        const empresaId = Number((req.user as { empresaId?: number | null } | undefined)?.empresaId);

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

        const respuesta: RespuestaEstadoCuenta = {
            empresa: { id: empresa.id_empresa, nombre: empresa.nombre, rut },
            hoy,
            generadoAt: new Date().toISOString(),
            emisores: EMISORES.map((e, i) => construirEmisor(e, calculos[i]!.data.documentos, rut, hoy)),
        };

        return res.json({ ok: true, data: respuesta });
    } catch (error) {
        console.error("[ESTADO CUENTA CLIENTE] Error:", error);
        return res.status(500).json({ ok: false, error: "No se pudo cargar el estado de cuenta." });
    }
}