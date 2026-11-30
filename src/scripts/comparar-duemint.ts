// src/scripts/comparar-duemint.ts
//
// Fase 6a (corte con Duemint): compara, documento por documento, el export de
// facturas de Duemint con el núcleo CxC del CRM. SOLO LECTURA (no escribe en la BD
// y no consulta BaseAPI).
//
//   npx tsx src/scripts/comparar-duemint.ts <export.xlsx> <rids|econnet> [--detalle] [--csv] [--desde=AAAA]
//
//   --detalle  lista también las diferencias informativas (fecha de pago, documentos
//              anteriores al RCV leído y documentos pagados que solo están en el CRM)
//   --csv      escribe "Claude outputs/comparar-duemint-<empresa>-<fecha>.csv" (carpeta ignorada por git)
//   --desde    solo caches RCV desde ese año (por defecto, todos)
//
// Cruce por tipo + folio (factura afecta 33, exenta 34, ND 56). Equivalencias de estado:
//   Duemint «Pagado»                  ↔ CRM PAGADO
//   Duemint «Vencido» / «por vencer»  ↔ CRM VENCIDO / PENDIENTE (abierto)
//   Duemint «Anulado»                 ↔ CRM COMPENSADO (NC) o PAGADO con forma de pago AJUSTE

import "dotenv/config";

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { prisma } from "../lib/prisma.js";
import { normalizarRutRcv } from "../service/baseapi/rcv-concilacion.mapper.js";
import {
    obtenerDocumentosCxc,
    type DocumentoCxc,
} from "../service/baseapi/finanzas/cxc-documentos.service.js";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx");

/* =========================================================
   ARGUMENTOS
   ========================================================= */

const args = process.argv.slice(2);
const posicionales = args.filter((a) => !a.startsWith("--"));
const archivo = posicionales[0];
const empresa = (posicionales[1] ?? "").toLowerCase();
const detalle = args.includes("--detalle");
const csv = args.includes("--csv");
const desdeArg = args.find((a) => a.startsWith("--desde="))?.split("=")[1];
const desdeAno = desdeArg ? Number(desdeArg) : undefined;

if (!archivo || (empresa !== "rids" && empresa !== "econnet")) {
    console.error("Uso: npx tsx src/scripts/comparar-duemint.ts <export.xlsx> <rids|econnet> [--detalle] [--csv] [--desde=AAAA]");
    process.exit(1);
}

if (desdeAno !== undefined && !Number.isInteger(desdeAno)) {
    console.error("--desde debe ser un año (AAAA)");
    process.exit(1);
}

/* =========================================================
   TIPOS
   ========================================================= */

type Clase = "PAGADO" | "ABIERTO" | "ANULADO";

type DocDuemint = {
    fila: number;
    tipoDoc: string;
    folio: string;
    rut: string;
    cliente: string;
    emision: string | null;
    vencimiento: string | null;
    total: number;
    pagado: number;
    notasCredito: number;
    porPagar: number;
    estado: string;
    clase: Clase | null;
    pago: string | null;
};

type Categoria =
    | "SOLO_DUEMINT"
    | "SOLO_DUEMINT_ANTES_RCV"
    | "SOLO_CRM_ABIERTO"
    | "SOLO_CRM_CERRADO"
    | "ESTADO"
    | "SALDO"
    | "VENCIMIENTO"
    | "VENCIMIENTO_CRITERIO"
    | "TOTAL"
    | "NOTAS_CREDITO"
    | "RUT"
    | "FECHA_PAGO"
    | "SIN_TIPO";

type Diferencia = {
    categoria: Categoria;
    doc: string;
    cliente: string;
    duemint: string;
    crm: string;
    nota: string;
};

/** Las informativas solo se listan con --detalle (siempre se cuentan y van al CSV). */
const INFORMATIVAS = new Set<Categoria>(["SOLO_DUEMINT_ANTES_RCV", "SOLO_CRM_CERRADO", "VENCIMIENTO_CRITERIO", "FECHA_PAGO", "SIN_TIPO"]);

/*
 * Decisión 30-11: en RIDS se mantienen los vencimientos del CRM (días de crédito por
 * cliente). El export de Duemint trae siempre el día 27 del mes, así que esas
 * diferencias se informan aparte y no se cuentan como «a revisar».
 */
const VENCIMIENTO_POR_CRITERIO = new Set(["rids"]);

const TITULOS: Record<Categoria, string> = {
    SOLO_DUEMINT: "Solo en Duemint (dentro del periodo del RCV)",
    SOLO_DUEMINT_ANTES_RCV: "Solo en Duemint, anteriores al RCV leído",
    SOLO_CRM_ABIERTO: "Solo en el CRM y abiertos (se cobran en el CRM)",
    SOLO_CRM_CERRADO: "Solo en el CRM, pagados o compensados",
    ESTADO: "Estado distinto",
    SALDO: "Saldo por pagar distinto (abiertos en ambos)",
    VENCIMIENTO: "Vencimiento distinto (abiertos en ambos)",
    VENCIMIENTO_CRITERIO: "Vencimiento distinto por criterio (CRM: días de crédito)",
    TOTAL: "Total del documento distinto",
    NOTAS_CREDITO: "Notas de crédito distintas",
    RUT: "RUT distinto",
    FECHA_PAGO: "Fecha de pago distinta",
    SIN_TIPO: "Filas de Duemint sin tipo de documento (no se cruzan)",
};

/* =========================================================
   FORMATO Y NORMALIZACIÓN
   ========================================================= */

const clp = (n: number) => n.toLocaleString("es-CL");
const col = (texto: string | number, ancho: number) => String(texto).padEnd(ancho).slice(0, ancho);
const der = (texto: string | number, ancho: number) => String(texto).padStart(ancho).slice(-ancho);

function texto(valor: unknown): string {
    return String(valor ?? "").trim();
}

function numero(valor: unknown): number {
    if (typeof valor === "number") return Number.isFinite(valor) ? valor : 0;
    const limpio = texto(valor).replace(/\./g, "").replace(",", ".");
    const n = Number(limpio);
    return Number.isFinite(n) ? n : 0;
}

function folioNormalizado(valor: unknown): string {
    return texto(valor).replace(/^0+(?=\d)/, "");
}

/** dd/mm/aaaa, Date o número de Excel → AAAA-MM-DD */
function fechaIso(valor: unknown): string | null {
    if (valor === null || valor === undefined || valor === "") return null;

    if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
        return `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, "0")}-${String(valor.getDate()).padStart(2, "0")}`;
    }

    if (typeof valor === "number") {
        const fecha = XLSX.SSF.parse_date_code(valor);
        return fecha ? `${fecha.y}-${String(fecha.m).padStart(2, "0")}-${String(fecha.d).padStart(2, "0")}` : null;
    }

    const t = texto(valor);
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
    if (dmy) return `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;

    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

function tipoDuemint(valor: unknown): string | null {
    const t = texto(valor)
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toUpperCase();

    if (!t) return null;
    if (t.includes("FACTURA") && t.includes("EXENTA")) return "34";
    if (t.includes("FACTURA")) return "33";
    if (t.includes("NOTA") && t.includes("DEBITO")) return "56";
    if (t.includes("NOTA") && t.includes("CREDITO")) return "61";
    return null;
}

function claseDuemint(estado: string): Clase | null {
    const t = estado.toUpperCase();
    if (t.includes("PAGADO")) return "PAGADO";
    if (t.includes("ANULADO")) return "ANULADO";
    if (t.includes("VENCIDO") || t.includes("POR VENCER")) return "ABIERTO";
    return null;
}

/** Clases de Duemint que se aceptan para el estado del CRM. */
function clasesCrm(d: DocumentoCxc): Clase[] {
    if (d.estado === "PENDIENTE" || d.estado === "VENCIDO") return ["ABIERTO"];
    if (d.estado === "COMPENSADO") return ["ANULADO"];
    return d.formaPago?.toUpperCase() === "AJUSTE" ? ["PAGADO", "ANULADO"] : ["PAGADO"];
}

/** «Documento Pagado» → «Pagado» */
function estadoCorto(estado: string): string {
    return estado.replace(/^Documento\s+/i, "");
}

function estadoCrmTexto(d: DocumentoCxc): string {
    return d.estado === "PAGADO" && d.formaPago ? `PAGADO (${d.formaPago})` : d.estado;
}

function csvEscapar(valor: unknown) {
    const t = String(valor ?? "");
    return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/* =========================================================
   LECTURA DEL EXPORT
   ========================================================= */

function leerDuemint(ruta: string): { documentos: DocDuemint[]; sinTipo: DocDuemint[] } {
    const libro = XLSX.readFile(ruta, { cellDates: true });
    const nombreHoja = libro.SheetNames[0];
    const hoja = nombreHoja ? libro.Sheets[nombreHoja] : undefined;
    if (!hoja) throw new Error("El archivo no tiene hojas.");

    const filas = XLSX.utils.sheet_to_json(hoja, { defval: null }) as Array<Record<string, unknown>>;
    const requeridas = ["Folio", "Rut", "Tipo", "Estado", "Total", "Monto Por Pagar"];
    const faltantes = requeridas.filter((c) => filas.length > 0 && !(c in filas[0]!));
    if (faltantes.length > 0) throw new Error(`El export no tiene las columnas: ${faltantes.join(", ")}`);

    const documentos: DocDuemint[] = [];
    const sinTipo: DocDuemint[] = [];

    filas.forEach((f, i) => {
        const estado = texto(f["Estado"]);
        const doc: DocDuemint = {
            fila: i + 2,
            tipoDoc: tipoDuemint(f["Tipo"]) ?? "",
            folio: folioNormalizado(f["Folio"]),
            rut: normalizarRutRcv(f["Rut"]),
            cliente: texto(f["Cliente"]),
            emision: fechaIso(f["Emisión"]),
            vencimiento: fechaIso(f["Vencimiento"]),
            total: numero(f["Total"]),
            pagado: numero(f["Monto Pagado"]),
            notasCredito: numero(f["Notas de credito"]),
            porPagar: numero(f["Monto Por Pagar"]),
            estado,
            clase: claseDuemint(estado),
            pago: fechaIso(f["Pago"]),
        };

        if (!doc.folio) return;
        (doc.tipoDoc && doc.tipoDoc !== "61" ? documentos : sinTipo).push(doc);
    });

    return { documentos, sinTipo };
}

/* =========================================================
   MAIN
   ========================================================= */

async function main() {
    const { documentos: duemint, sinTipo } = leerDuemint(path.resolve(archivo!));

    // El núcleo CxC escribe logs de diagnóstico (y avisos de xmldom al leer XML de NC):
    // se silencian mientras carga.
    const logOriginal = console.log;
    const warnOriginal = console.warn;
    console.log = () => undefined;
    console.warn = () => undefined;

    let resultado: Awaited<ReturnType<typeof obtenerDocumentosCxc>>;
    try {
        resultado = await obtenerDocumentosCxc({
            empresaKey: empresa as "rids" | "econnet",
            ...(desdeAno !== undefined ? { desdeAno } : {}),
        });
    } finally {
        console.log = logOriginal;
        console.warn = warnOriginal;
    }

    const { documentos: crm, diagnostico, hoy } = resultado;
    const primerPeriodo = [...diagnostico.periodosLeidos].sort()[0] ?? null;

    const crmPorClave = new Map<string, DocumentoCxc>();
    for (const d of crm) crmPorClave.set(`${d.tipoDoc}-${folioNormalizado(d.folio)}`, d);

    const diferencias: Diferencia[] = [];
    const agregar = (categoria: Categoria, doc: string, cliente: string, duemintTxt: string, crmTxt: string, nota = "") =>
        diferencias.push({ categoria, doc, cliente, duemint: duemintTxt, crm: crmTxt, nota });

    const vistosEnDuemint = new Set<string>();
    let cruzados = 0;

    for (const dm of duemint) {
        const clave = `${dm.tipoDoc}-${dm.folio}`;
        vistosEnDuemint.add(clave);
        const c = crmPorClave.get(clave);

        if (!c) {
            const antes = primerPeriodo !== null && dm.emision !== null && dm.emision.slice(0, 7) < primerPeriodo;
            agregar(
                antes ? "SOLO_DUEMINT_ANTES_RCV" : "SOLO_DUEMINT",
                clave,
                dm.cliente,
                `${estadoCorto(dm.estado)} · total ${clp(dm.total)} · x pagar ${clp(dm.porPagar)} · ${dm.emision ?? "-"}`,
                "-",
                antes ? `primer periodo RCV ${primerPeriodo}` : "",
            );
            continue;
        }

        cruzados++;
        const cliente = dm.cliente || c.razonSocial || "";

        if (dm.rut && c.rutContraparte && dm.rut !== normalizarRutRcv(c.rutContraparte)) {
            agregar("RUT", clave, cliente, dm.rut, normalizarRutRcv(c.rutContraparte));
        }

        if (Math.round(dm.total) !== Math.round(c.montoOriginal)) {
            agregar("TOTAL", clave, cliente, clp(dm.total), clp(c.montoOriginal));
        }

        const aceptadas = clasesCrm(c);
        if (!dm.clase || !aceptadas.includes(dm.clase)) {
            agregar(
                "ESTADO",
                clave,
                cliente,
                `${estadoCorto(dm.estado)} · x pagar ${clp(dm.porPagar)}`,
                `${estadoCrmTexto(c)} · saldo ${clp(c.saldo)}`,
                c.montoAbonado > 0 ? `abonado en CRM ${clp(c.montoAbonado)}` : "",
            );
            continue;
        }

        // Anulado en Duemint: aceptado como COMPENSADO o AJUSTE; no se comparan montos.
        if (dm.clase === "ANULADO") continue;

        if (Math.round(dm.notasCredito) !== Math.round(c.montoNotasCredito)) {
            agregar("NOTAS_CREDITO", clave, cliente, clp(dm.notasCredito), clp(c.montoNotasCredito));
        }

        if (dm.clase === "ABIERTO") {
            if (Math.abs(dm.porPagar - c.saldo) >= 1) {
                agregar(
                    "SALDO",
                    clave,
                    cliente,
                    clp(dm.porPagar),
                    clp(c.saldo),
                    [dm.pagado > 0 ? `pagado en Duemint ${clp(dm.pagado)}` : "", c.montoAbonado > 0 ? `abonado en CRM ${clp(c.montoAbonado)}` : ""]
                        .filter(Boolean)
                        .join(" · "),
                );
            }

            if ((dm.vencimiento ?? "") !== (c.fechaVencimiento ?? "")) {
                agregar(VENCIMIENTO_POR_CRITERIO.has(empresa) ? "VENCIMIENTO_CRITERIO" : "VENCIMIENTO", clave, cliente, dm.vencimiento ?? "sin fecha", c.fechaVencimiento ?? "sin fecha", `origen CRM ${c.origenVencimiento}`);
            }
        }

        if (dm.clase === "PAGADO" && (dm.pago ?? "") !== (c.pagadoAt ?? "")) {
            agregar("FECHA_PAGO", clave, cliente, dm.pago ?? "-", c.pagadoAt ?? "-", c.formaPago ?? "");
        }
    }

    for (const c of crm) {
        const clave = `${c.tipoDoc}-${folioNormalizado(c.folio)}`;
        if (vistosEnDuemint.has(clave)) continue;

        const abierto = c.estado === "PENDIENTE" || c.estado === "VENCIDO";
        agregar(
            abierto ? "SOLO_CRM_ABIERTO" : "SOLO_CRM_CERRADO",
            clave,
            c.razonSocial ?? "",
            "-",
            `${estadoCrmTexto(c)} · saldo ${clp(c.saldo)} · ${c.fechaEmision ?? "-"}`,
        );
    }

    for (const dm of sinTipo) {
        agregar("SIN_TIPO", `fila ${dm.fila} · folio ${dm.folio}`, dm.cliente, `${estadoCorto(dm.estado)} · total ${clp(dm.total)} · ${dm.emision ?? "-"}`, "-");
    }

    /* ---------- Totales abiertos ---------- */

    const abiertosDm = duemint.filter((d) => d.clase === "ABIERTO");
    const abiertosCrm = crm.filter((d) => d.estado === "PENDIENTE" || d.estado === "VENCIDO");
    const suma = (lista: number[]) => lista.reduce((a, b) => a + b, 0);
    const totalDm = suma(abiertosDm.map((d) => d.porPagar));
    const totalCrm = suma(abiertosCrm.map((d) => d.saldo));

    const vencidoDm = suma(abiertosDm.filter((d) => /VENCIDO/i.test(d.estado) && !/POR VENCER/i.test(d.estado)).map((d) => d.porPagar));
    const vencidoCrm = suma(abiertosCrm.filter((d) => d.estado === "VENCIDO").map((d) => d.saldo));

    /* ---------- Salida ---------- */

    console.log(`\n=== Duemint vs CRM · ${empresa.toUpperCase()} · hoy ${hoy} ===`);
    console.log(`Export: ${path.basename(archivo!)} · ${duemint.length} documentos (+${sinTipo.length} sin tipo)`);
    console.log(`CRM:    ${crm.length} documentos cobrables · RCV ${primerPeriodo ?? "-"} → ${diagnostico.periodosLeidos.slice().sort().pop() ?? "-"}`);
    console.log(`Cruzados por tipo + folio: ${cruzados}\n`);

    console.log(`${col("Abiertos", 18)} ${der("Duemint", 14)} ${der("Docs", 5)}   ${der("CRM", 14)} ${der("Docs", 5)}   ${der("Diferencia", 12)}`);
    console.log(`${col("Total abierto", 18)} ${der(clp(totalDm), 14)} ${der(abiertosDm.length, 5)}   ${der(clp(totalCrm), 14)} ${der(abiertosCrm.length, 5)}   ${der(clp(totalCrm - totalDm), 12)}  ${totalCrm === totalDm && abiertosCrm.length === abiertosDm.length ? "OK" : "≠"}`);
    console.log(`${col("  de ello vencido", 18)} ${der(clp(vencidoDm), 14)} ${der("", 5)}   ${der(clp(vencidoCrm), 14)} ${der("", 5)}   ${der(clp(vencidoCrm - vencidoDm), 12)}`);

    const categorias = Object.keys(TITULOS) as Categoria[];
    const porCategoria = new Map(categorias.map((cat) => [cat, diferencias.filter((d) => d.categoria === cat)]));

    console.log("\nDiferencias");
    for (const cat of categorias) {
        const n = porCategoria.get(cat)!.length;
        console.log(`  ${col(TITULOS[cat], 56)} ${der(n, 5)}${INFORMATIVAS.has(cat) ? "  (informativa)" : ""}`);
    }

    for (const cat of categorias) {
        const lista = porCategoria.get(cat)!;
        if (lista.length === 0 || (INFORMATIVAS.has(cat) && !detalle)) continue;

        console.log(`\n${TITULOS[cat]} (${lista.length})`);
        console.log(`  ${col("Doc", 10)} ${col("Cliente", 30)} ${col("Duemint", 54)} ${col("CRM", 46)} Nota`);
        for (const d of lista) {
            console.log(`  ${col(d.doc, 10)} ${col(d.cliente, 30)} ${col(d.duemint, 54)} ${col(d.crm, 46)} ${d.nota}`);
        }
    }

    if (!detalle && diferencias.some((d) => INFORMATIVAS.has(d.categoria))) {
        console.log("\n(Las informativas se listan con --detalle o --csv)");
    }

    if (csv) {
        const carpeta = path.resolve(process.cwd(), "Claude outputs");
        mkdirSync(carpeta, { recursive: true });
        const salida = path.join(carpeta, `comparar-duemint-${empresa}-${hoy}.csv`);
        const cabecera = ["categoria", "documento", "cliente", "duemint", "crm", "nota"];
        const filas = diferencias.map((d) => [TITULOS[d.categoria], d.doc, d.cliente, d.duemint, d.crm, d.nota].map(csvEscapar).join(";"));

        // BOM para que Excel abra bien las tildes.
        writeFileSync(salida, `﻿${[cabecera.join(";"), ...filas].join("\r\n")}`, "utf8");
        console.log(`\nCSV: ${salida} (${filas.length} diferencias)`);
    }

    console.log("");
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });