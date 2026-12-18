// src/service/ia/cotizacion-ia.service.ts
// Arma una propuesta de ítems de cotización a partir de las indicaciones del técnico.
//
// Flujo (la IA nunca pone precios por su cuenta):
//   1. La IA separa las indicaciones en líneas: tipo, qué se pide, cantidad, y el precio
//      o el descuento SOLO si el técnico los escribió.
//   2. El código busca candidatos en el catálogo (productos y servicios activos).
//      Si el técnico dio un rango de precio («menor a 1.000.000»), se filtran por ese rango.
//   3. La IA marca, por línea, los candidatos que cumplen lo pedido; el código propone el más barato.
//   4. El código arma los ítems con los precios del catálogo. Si el técnico indicó un precio,
//      se usa ese y se marca. Lo que no está en el catálogo queda como ítem libre en $0.
//
// No guarda nada: devuelve una propuesta que el técnico revisa y agrega a la cotización.

import { prisma } from "../../lib/prisma.js";
import { anonimizarTexto, iaJson, IaNoDisponibleError } from "./ia-cliente.service.js";
import { obtenerDolarObservado } from "../tipo-cambio.service.js";

export const MAX_CHARS_INDICACIONES = 1_500;
const MAX_LINEAS = 25;
const MAX_CANDIDATOS = 8;

export class CotizacionIaLimiteUsuarioError extends Error { }

/** Una opción del catálogo para una línea (para el selector de la vista previa). */
export type AlternativaIa = {
    clave: string; // P12 / S4
    tipo: "PRODUCTO" | "SERVICIO";
    productoId: number | null;
    servicioId: number | null;
    nombre: string;
    descripcion: string;
    /** Precio de venta unitario del catálogo en CLP. */
    precio: number;
    precioCosto: number | null;
    porcGanancia: number | null;
    sku: string | null;
    imagen: string | null;
    tieneIVA: boolean;
    /** true si la IA indicó que cumple lo pedido (para agrupar el selector). */
    cumple?: boolean;
};

export type ItemPropuestoIa = {
    linea: number;
    tipo: "PRODUCTO" | "SERVICIO";
    origen: "CATALOGO" | "LIBRE";
    productoId: number | null;
    servicioId: number | null;
    nombre: string;
    descripcion: string;
    cantidad: number;
    /** Precio de venta unitario en CLP (catálogo o indicado por el técnico). */
    precio: number;
    precioCosto: number | null;
    porcGanancia: number | null;
    sku: string | null;
    imagen: string | null;
    tieneIVA: boolean;
    precioIndicado: boolean;
    descuentoPorcentaje: number | null;
    /** Lo que pidió el técnico para esa línea. */
    pedido: string;
    motivo: string;
    /** Clave del catálogo elegida (null si es ítem libre). */
    clave: string | null;
    /** Rango de precio pedido para esta línea, en CLP (null si no se indicó). */
    rango: { min: number | null; max: number | null } | null;
    /** true si el técnico indicó con o sin IVA (para esta línea o para toda la cotización). */
    ivaIndicado: boolean;
    /** Descuento en pesos por unidad («$10.000 de descuento por equipo»); se convierte a % al agregar. */
    descuentoMontoUnitario: number | null;
    /** Candidatos del catálogo para esta línea, para cambiar la elección en la vista previa. */
    alternativas: AlternativaIa[];
};

export type ResultadoCotizacionIa = {
    items: ItemPropuestoIa[];
    descuentoGeneralPorcentaje: number | null;
    /** Descuento general en pesos («$20.000 de descuento en total»); se convierte a % al agregar. */
    descuentoGeneralMonto: number | null;
    observaciones: string;
    /** Cliente tal como lo escribió el técnico (nombre). Vacío si no lo indicó. */
    cliente: string;
    /** RUT escrito en las indicaciones (se lee del texto original: a la IA llega anonimizado). */
    clienteRut: string | null;
    /** Moneda pedida: USD solo si el texto habla de dólares; null si no lo dice. */
    moneda: "CLP" | "USD" | null;
    /** Tasa del dólar SOLO si el técnico la escribió. */
    tasaCambio: number | null;
    /** Categorías de productos del catálogo (para crear un producto desde la vista previa). */
    categorias: string[];
};

/* =========================================================
   CATÁLOGO
========================================================= */

const PALABRAS_VACIAS = new Set([
    "de", "del", "la", "las", "el", "los", "un", "una", "unos", "unas", "y", "o", "con", "sin", "para", "por",
    "en", "a", "al", "que", "se", "su", "sus", "mas", "c/u", "cu", "x", "unidad", "unidades", "und", "uds",
]);

function normalizar(texto: string) {
    return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function tokens(texto: string) {
    return Array.from(
        new Set(
            normalizar(texto)
                .split(/[^a-z0-9]+/)
                .filter((t) => t.length >= 2 && !PALABRAS_VACIAS.has(t))
        )
    ).slice(0, 10);
}

type Candidato = {
    clave: string; // P12 / S4
    tipo: "PRODUCTO" | "SERVICIO";
    id: number;
    nombre: string;
    detalle: string;
    textoNombre: string;
    textoResto: string;
};

async function cargarCatalogo() {
    const [productos, servicios] = await Promise.all([
        prisma.productoGestioo.findMany({
            where: { activo: true },
            select: {
                id: true, nombre: true, descripcion: true, categoria: true, serie: true,
                precio: true, precioTotal: true, porcGanancia: true, imagen: true,
                marca: { select: { nombre: true } },
                modelo: { select: { nombre: true } },
            },
            take: 5_000,
        }),
        prisma.servicioGestioo.findMany({
            where: { activo: true },
            select: { id: true, nombre: true, descripcion: true, categoria: true, precio: true },
            take: 2_000,
        }),
    ]);

    const candidatos: Candidato[] = [
        ...productos.map((p) => {
            const marcaModelo = [p.marca?.nombre, p.modelo?.nombre].filter(Boolean).join(" ");
            return {
                clave: `P${p.id}`,
                tipo: "PRODUCTO" as const,
                id: p.id,
                nombre: p.nombre,
                detalle: [marcaModelo, p.categoria, (p.descripcion ?? "").slice(0, 120)].filter(Boolean).join(" · "),
                textoNombre: normalizar(`${p.nombre} ${marcaModelo}`),
                textoResto: normalizar(`${p.descripcion ?? ""} ${p.categoria ?? ""} ${p.serie ?? ""}`),
            };
        }),
        ...servicios.map((s) => ({
            clave: `S${s.id}`,
            tipo: "SERVICIO" as const,
            id: s.id,
            nombre: s.nombre,
            detalle: [s.categoria, (s.descripcion ?? "").slice(0, 120)].filter(Boolean).join(" · "),
            textoNombre: normalizar(s.nombre),
            textoResto: normalizar(`${s.descripcion ?? ""} ${s.categoria ?? ""}`),
        })),
    ];

    return {
        candidatos,
        productos: new Map(productos.map((p) => [p.id, p])),
        servicios: new Map(servicios.map((s) => [s.id, s])),
    };
}

/** Puntaje de cada candidato para un texto (preferencia por el tipo pedido, sin excluir el otro). */
function puntajes(todos: Candidato[], texto: string, tipo: "PRODUCTO" | "SERVICIO") {
    const claves = tokens(texto);
    const resultado = new Map<string, number>();
    if (claves.length === 0) return resultado;

    for (const c of todos) {
        let puntos = 0;
        for (const t of claves) {
            if (c.textoNombre.includes(t)) puntos += 2;
            else if (c.textoResto.includes(t)) puntos += 1;
        }
        if (puntos > 0 && c.tipo === tipo) puntos += 0.5;
        // Proporción de palabras encontradas: comparable entre textos de distinto largo.
        if (puntos >= 2) resultado.set(c.clave, puntos / claves.length);
    }
    return resultado;
}

/**
 * Candidatos de una línea. Para que el resultado no dependa de las palabras exactas que escribió la IA,
 * se busca con la búsqueda de la IA, con el pedido y con ambos, y se toma el mejor puntaje de cada candidato.
 * Si hay rango de precio, se descartan los que quedan fuera. Orden: puntaje y, a igual puntaje, el más barato.
 */
function candidatosParaLinea(
    catalogo: Catalogo,
    linea: { busqueda: string; pedido: string; tipo: "PRODUCTO" | "SERVICIO" },
    rango: { min: number | null; max: number | null } | null
) {
    const mejor = new Map<string, number>();
    for (const texto of [linea.busqueda, linea.pedido, `${linea.busqueda} ${linea.pedido}`]) {
        for (const [clave, p] of puntajes(catalogo.candidatos, texto, linea.tipo)) {
            mejor.set(clave, Math.max(mejor.get(clave) ?? 0, p));
        }
    }

    const porClave = new Map(catalogo.candidatos.map((c) => [c.clave, c]));

    return Array.from(mejor.entries())
        .map(([clave, puntos]) => ({ c: porClave.get(clave)!, puntos, precio: precioVentaCatalogo(clave, catalogo) }))
        .filter((x) => x.c && dentroDeRango(x.precio, rango))
        .sort((a, b) => b.puntos - a.puntos || ordenPrecio(a.precio) - ordenPrecio(b.precio) || a.c.id - b.c.id)
        .slice(0, MAX_CANDIDATOS)
        .map((x) => x.c);
}

function dentroDeRango(precio: number, rango: { min: number | null; max: number | null } | null) {
    if (!rango) return true;
    if (precio <= 0) return false; // sin precio de venta no se puede saber si cumple el rango
    if (rango.min !== null && precio < rango.min) return false;
    if (rango.max !== null && precio > rango.max) return false;
    return true;
}

/* =========================================================
   PASO 1: separar las indicaciones en líneas
========================================================= */

type LineaIa = {
    tipo: "PRODUCTO" | "SERVICIO";
    pedido: string;
    busqueda: string;
    cantidad: number;
    precioUnitario: number | null;
    descuentoPorcentaje: number | null;
    precioMinimo: number | null;
    precioMaximo: number | null;
    monedaRango: string | null;
    conIVA: boolean | null;
    descuentoMonto: number | null;
    descuentoMontoPor: string | null;
};

const ESQUEMA_LINEAS = {
    name: "lineas_cotizacion",
    schema: {
        type: "object",
        additionalProperties: false,
        required: [
            "lineas", "descuentoGeneralPorcentaje", "descuentoGeneralMonto", "ivaGeneral",
            "observaciones", "cliente", "moneda", "tasaCambio",
        ],
        properties: {
            lineas: {
                type: "array",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: [
                        "tipo", "pedido", "busqueda", "cantidad", "precioUnitario", "descuentoPorcentaje",
                        "precioMinimo", "precioMaximo", "monedaRango",
                        "conIVA", "descuentoMonto", "descuentoMontoPor",
                    ],
                    properties: {
                        tipo: { type: "string", enum: ["PRODUCTO", "SERVICIO"] },
                        pedido: { type: "string", description: "Lo que pidió el técnico para esta línea, en pocas palabras." },
                        busqueda: { type: "string", description: "Palabras clave para buscar en el catálogo (marca, modelo, tipo de equipo o servicio)." },
                        cantidad: { type: "integer" },
                        precioUnitario: {
                            type: ["number", "null"],
                            description: "Precio unitario exacto SOLO si el técnico fijó el precio («a $40.000 c/u», «por 300 mil cada uno»); si es un límite o rango, null.",
                        },
                        precioMinimo: {
                            type: ["number", "null"],
                            description: "Límite inferior de precio unitario si el técnico lo pidió («más de 300 mil», «desde», «entre 500 y 700 mil» → 500000); si no, null.",
                        },
                        precioMaximo: {
                            type: ["number", "null"],
                            description: "Límite superior de precio unitario si el técnico lo pidió («menor a 1.000.000», «hasta 800 mil», «máximo», «presupuesto de»); si no, null.",
                        },
                        monedaRango: {
                            type: ["string", "null"],
                            enum: ["CLP", "USD", null],
                            description: "Moneda del rango: USD si el límite está en dólares; CLP si está en pesos; null si no hay rango.",
                        },
                        conIVA: {
                            type: ["boolean", "null"],
                            description: "false si el técnico dice que ESTA línea va sin IVA o exenta; true si dice que va con IVA / más IVA; null si no lo dice para esta línea.",
                        },
                        descuentoMonto: {
                            type: ["number", "null"],
                            description: "Descuento en PESOS para esta línea («$10.000 de descuento por equipo» → 10000); null si no hay o si es en %.",
                        },
                        descuentoMontoPor: {
                            type: ["string", "null"],
                            enum: ["UNIDAD", "LINEA", null],
                            description: "UNIDAD si el descuento en pesos es por cada unidad («por equipo», «c/u», «cada uno»); LINEA si es por el total de la línea; null si no hay descuento en pesos.",
                        },
                        descuentoPorcentaje: {
                            type: ["number", "null"],
                            description: "Descuento en % SOLO si el técnico lo indicó para esta línea; si no, null.",
                        },
                    },
                },
            },
            descuentoGeneralPorcentaje: {
                type: ["number", "null"],
                description: "Descuento en % sobre toda la cotización SOLO si el técnico lo indicó; si no, null.",
            },
            descuentoGeneralMonto: {
                type: ["number", "null"],
                description: "Descuento en PESOS sobre toda la cotización («$20.000 de descuento en total»); null si no hay o si es en %.",
            },
            ivaGeneral: {
                type: ["boolean", "null"],
                description: "false si dice que TODA la cotización va sin IVA / exenta; true si dice que todo va con IVA / más IVA; null si no lo dice.",
            },
            observaciones: {
                type: "string",
                description: "Indicaciones que no son ítems (plazos, condiciones). Vacío si no hay. No incluyas el cliente, la moneda ni la tasa.",
            },
            cliente: {
                type: "string",
                description: "Nombre de la empresa o persona a quien va la cotización, tal como lo escribió el técnico. Vacío si no lo indica.",
            },
            moneda: {
                type: ["string", "null"],
                enum: ["CLP", "USD", null],
                description: "USD solo si pide cotizar en dólares (USD, US$, dólares); CLP si pide pesos explícitamente; si no lo dice, null.",
            },
            tasaCambio: {
                type: ["number", "null"],
                description: "Valor del dólar en pesos SOLO si el técnico lo escribió (ej. «dólar a 950» → 950); si no, null.",
            },
        },
    },
};

/* =========================================================
   PASO 2: elegir del catálogo
========================================================= */

type EleccionIa = { linea: number; validas: string[]; motivo: string };

const ESQUEMA_ELECCION = {
    name: "eleccion_catalogo",
    schema: {
        type: "object",
        additionalProperties: false,
        required: ["elecciones"],
        properties: {
            elecciones: {
                type: "array",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["linea", "validas", "motivo"],
                    properties: {
                        linea: { type: "integer" },
                        validas: {
                            type: "array",
                            items: { type: "string" },
                            description: "Claves (P12, S4) de TODOS los candidatos que cumplen lo pedido; vacío si ninguno.",
                        },
                        motivo: { type: "string", description: "Por qué esos candidatos o por qué ninguno, en una frase." },
                    },
                },
            },
        },
    },
};

/* =========================================================
   UTILIDADES
========================================================= */

function numeroValido(valor: unknown, min: number, max: number): number | null {
    const n = typeof valor === "number" ? valor : Number(valor);
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return n;
}

/*
 * El modelo a veces devuelve 0 en vez de null cuando no hay precio o descuento.
 * Solo se acepta un precio o descuento «indicado» si es mayor que 0 y el texto del técnico
 * tiene algo que lo respalde (un monto, «$», «mil», «c/u», «%», «descuento»...).
 */
function textoIndicaPrecio(texto: string) {
    return /\$|\bmil\b|mill[oó]n|millones|\bclp\b|pesos?\b|c\/u|cada uno|\d{4,}|\d{1,3}(?:\.\d{3})+/i.test(texto);
}

function textoIndicaDescuento(texto: string) {
    return /%|descuento|dcto|desc\.?\b|rebaja/i.test(texto);
}

/* Cliente, moneda y tasa: se validan contra el texto original para no aceptar inventos. */
const RE_RUT = /\b(\d{1,2}\.?\d{3}\.?\d{3}-[\dkK])\b/;

function rutEnTexto(texto: string): string | null {
    const m = texto.match(RE_RUT);
    return m?.[1] ? m[1].replace(/\./g, "").toUpperCase() : null;
}

function textoIndicaSinIva(texto: string) {
    return /sin\s+iva|exent|no\s+afect|libre\s+de\s+iva/i.test(texto);
}

function textoIndicaConIva(texto: string) {
    return /(con|m[aá]s|\+)\s*iva|iva\s+incluido|afecto\s+a\s+iva/i.test(texto);
}

/** IVA indicado validado contra el texto: false solo si el texto dice «sin IVA/exento», true solo si dice «con/más IVA». */
function ivaValidado(valor: boolean | null | undefined, texto: string): boolean | null {
    if (valor === false && textoIndicaSinIva(texto)) return false;
    if (valor === true && textoIndicaConIva(texto)) return true;
    return null;
}

function textoIndicaRango(texto: string) {
    return /menor|menos de|hasta|m[aá]ximo|tope|no m[aá]s de|no superior|bajo los|entre|mayor|m[aá]s de|m[ií]nimo|desde|sobre los|presupuesto|rango/i.test(texto);
}

function textoIndicaDolares(texto: string) {
    return /\busd\b|us\$|d[oó]lar/i.test(texto);
}

function textoIndicaPesos(texto: string) {
    return /\bclp\b|en pesos|pesos chilenos/i.test(texto);
}

function redondear(n: number) {
    return Math.round(n * 100) / 100;
}

type Catalogo = Awaited<ReturnType<typeof cargarCatalogo>>;

/** Datos y precios del catálogo para una clave (P12 / S4). Null si no existe. */
function desdeCatalogo(clave: string, catalogo: Catalogo): AlternativaIa | null {
    if (clave.startsWith("P")) {
        const p = catalogo.productos.get(Number(clave.slice(1)));
        if (!p) return null;
        return {
            clave,
            tipo: "PRODUCTO",
            productoId: p.id,
            servicioId: null,
            nombre: p.nombre,
            descripcion: p.descripcion ?? "",
            precio: redondear(Number(p.precioTotal ?? p.precio ?? 0) || 0),
            precioCosto: redondear(Number(p.precio ?? 0) || 0),
            porcGanancia: p.porcGanancia ?? null,
            sku: p.serie ?? null,
            imagen: p.imagen ?? null,
            tieneIVA: true,
        };
    }

    if (clave.startsWith("S")) {
        const s = catalogo.servicios.get(Number(clave.slice(1)));
        if (!s) return null;
        return {
            clave,
            tipo: "SERVICIO",
            productoId: null,
            servicioId: s.id,
            nombre: s.nombre,
            descripcion: s.descripcion ?? "",
            precio: redondear(Number(s.precio ?? 0) || 0),
            precioCosto: null,
            porcGanancia: null,
            sku: null,
            imagen: null,
            tieneIVA: false,
        };
    }

    return null;
}

/** Para ordenar de más barato a más caro: los productos sin precio de venta van al final. */
function ordenPrecio(precio: number) {
    return precio > 0 ? precio : Number.MAX_SAFE_INTEGER;
}

/** Precio de venta del catálogo (CLP) de una clave; 0 si no existe. */
function precioVentaCatalogo(clave: string, catalogo: Catalogo): number {
    return desdeCatalogo(clave, catalogo)?.precio ?? 0;
}

async function verificarTopeUsuario(usuarioId: number | null) {
    if (!usuarioId) return;
    const max = Number(process.env.IA_MAX_COTIZACION_USUARIO_DIA ?? 30) || 30;
    const desde = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const usadas = await prisma.iaLlamada.count({
        where: { modulo: "COTIZACION_IA_LINEAS", usuarioId, createdAt: { gte: desde } },
    });
    if (usadas >= max) {
        throw new CotizacionIaLimiteUsuarioError(
            `Llegaste al límite de ${max} cotizaciones armadas con IA en 24 horas (IA_MAX_COTIZACION_USUARIO_DIA).`
        );
    }
}

/* =========================================================
   PRINCIPAL
========================================================= */

export async function armarCotizacionIA(params: {
    indicaciones: string;
    usuarioId?: number | null;
}): Promise<ResultadoCotizacionIa> {
    const indicaciones = params.indicaciones.trim().slice(0, MAX_CHARS_INDICACIONES);
    const usuarioId = params.usuarioId ?? null;

    await verificarTopeUsuario(usuarioId);

    /* ---------- Paso 1 ---------- */
    const paso1 = await iaJson<{
        lineas: LineaIa[];
        descuentoGeneralPorcentaje: number | null;
        descuentoGeneralMonto: number | null;
        ivaGeneral: boolean | null;
        observaciones: string;
        cliente: string;
        moneda: string | null;
        tasaCambio: number | null;
    }>({
        modulo: "COTIZACION_IA_LINEAS",
        usuarioId,
        temperatura: 0,
        maxTokens: 1_500,
        esquema: ESQUEMA_LINEAS,
        mensajes: [
            {
                role: "system",
                content: [
                    "Eres asistente comercial de una empresa chilena de soporte TI.",
                    "Separa las indicaciones del técnico en líneas de cotización.",
                    "PRODUCTO = equipo, accesorio, repuesto o licencia; SERVICIO = trabajo (instalación, configuración, mantención, visita, soporte).",
                    "Si piden algo para varias personas o equipos, usa esa cantidad (ej. «Office para 3 usuarios» → cantidad 3).",
                    "Cantidad mínima 1. No inventes ítems que el técnico no pidió.",
                    "Precio y descuento: SOLO si el técnico los escribió; si no, null. Interpreta montos chilenos («300 mil» = 300000, «$1.200.000» = 1200000).",
                    "Un límite («menor a», «hasta», «máximo», «más de», «entre … y …», «presupuesto») NO es un precio: va en precioMinimo/precioMaximo y precioUnitario queda null.",
                    "Descuento en % → descuentoPorcentaje / descuentoGeneralPorcentaje; descuento en pesos → descuentoMonto (con descuentoMontoPor) / descuentoGeneralMonto. Nunca ambos para lo mismo.",
                    "IVA: «sin IVA», «exento», «no afecto» → false; «con IVA», «más IVA», «+ IVA» → true. Si es para todo, usa ivaGeneral; si es para una línea, conIVA de esa línea.",
                    "Un descuento que aplica a todo va en descuentoGeneralPorcentaje, no repetido por línea.",
                    "Si indica el cliente (empresa o persona), ponlo en cliente y no en observaciones. Moneda y tasa del dólar solo si las indica.",
                ].join(" "),
            },
            { role: "user", content: anonimizarTexto(indicaciones) },
        ],
    });

    const hayPrecio = textoIndicaPrecio(indicaciones);
    const hayDescuento = textoIndicaDescuento(indicaciones);

    const hayRango = textoIndicaRango(indicaciones);

    const lineas = (paso1.lineas ?? [])
        .slice(0, MAX_LINEAS)
        .map((l) => {
            const min = hayRango ? numeroValido(l.precioMinimo, 1, 10_000_000_000) : null;
            const max = hayRango ? numeroValido(l.precioMaximo, 1, 10_000_000_000) : null;
            let precioUnitario = hayPrecio ? numeroValido(l.precioUnitario, 1, 10_000_000_000) : null;
            // Si el «precio» es igual a un límite del rango, era el límite: no es un precio indicado.
            if (precioUnitario !== null && (precioUnitario === min || precioUnitario === max)) precioUnitario = null;

            return {
                tipo: l.tipo === "SERVICIO" ? ("SERVICIO" as const) : ("PRODUCTO" as const),
                pedido: String(l.pedido ?? "").trim().slice(0, 200) || "Ítem",
                busqueda: String(l.busqueda ?? l.pedido ?? "").trim().slice(0, 200),
                cantidad: Math.max(1, Math.min(9_999, Math.round(numeroValido(l.cantidad, 1, 9_999) ?? 1))),
                precioUnitario,
                descuentoPorcentaje: hayDescuento ? numeroValido(l.descuentoPorcentaje, 0.01, 100) : null,
                conIVA: ivaValidado(l.conIVA, indicaciones),
                // Descuento en pesos: solo si el texto habla de descuento y de montos; el % tiene prioridad.
                descuentoMonto:
                    hayDescuento && hayPrecio && !(numeroValido(l.descuentoPorcentaje, 0.01, 100))
                        ? numeroValido(l.descuentoMonto, 1, 10_000_000_000)
                        : null,
                descuentoMontoPor: l.descuentoMontoPor === "LINEA" ? ("LINEA" as const) : ("UNIDAD" as const),
                rangoOriginal:
                    min !== null || max !== null
                        ? { min, max, moneda: l.monedaRango === "USD" && textoIndicaDolares(indicaciones) ? ("USD" as const) : ("CLP" as const) }
                        : null,
            };
        });

    // Datos de la cotización (cliente, moneda, tasa), validados contra el texto original.
    const monedaIa = paso1.moneda === "USD" || paso1.moneda === "CLP" ? paso1.moneda : null;
    const datosCotizacion = {
        cliente: String(paso1.cliente ?? "").trim().slice(0, 120),
        clienteRut: rutEnTexto(indicaciones),
        moneda:
            monedaIa === "USD" && textoIndicaDolares(indicaciones) ? ("USD" as const)
                : monedaIa === "CLP" && textoIndicaPesos(indicaciones) ? ("CLP" as const)
                    : null,
        tasaCambio: textoIndicaDolares(indicaciones) ? numeroValido(paso1.tasaCambio, 100, 10_000) : null,
    };

    if (lineas.length === 0) {
        return {
            items: [],
            descuentoGeneralPorcentaje: null,
            descuentoGeneralMonto: null,
            observaciones: String(paso1.observaciones ?? "").trim(),
            ...datosCotizacion,
            categorias: [],
        };
    }

    /* ---------- Paso 2 ---------- */
    const ivaGeneral = ivaValidado(paso1.ivaGeneral, indicaciones);
    const descuentoGeneralPct = hayDescuento ? numeroValido(paso1.descuentoGeneralPorcentaje, 0.01, 100) : null;

    const catalogo = await cargarCatalogo();

    // Rangos en USD → CLP con la tasa escrita o, si no, el dólar del día.
    let tasaRango: number | null = datosCotizacion.tasaCambio;
    if (tasaRango === null && lineas.some((l) => l.rangoOriginal?.moneda === "USD")) {
        try {
            tasaRango = (await obtenerDolarObservado()).valor;
        } catch {
            tasaRango = null;
        }
    }

    const rangos = lineas.map((l) => {
        const r = l.rangoOriginal;
        if (!r) return null;
        if (r.moneda === "USD") {
            if (!tasaRango) return null; // sin tasa no se puede filtrar: se ignora el rango
            return {
                min: r.min !== null ? redondear(r.min * tasaRango) : null,
                max: r.max !== null ? redondear(r.max * tasaRango) : null,
            };
        }
        return { min: r.min, max: r.max };
    });

    const candidatosPorLinea = lineas.map((l, i) => candidatosParaLinea(catalogo, l, rangos[i] ?? null));

    let elecciones: EleccionIa[] = [];

    if (candidatosPorLinea.some((c) => c.length > 0)) {
        const bloque = lineas
            .map((l, i) => {
                const cands = candidatosPorLinea[i] ?? [];
                const lista = cands.length
                    ? cands.map((c) => `  - ${c.clave} [${c.tipo}] ${c.nombre}${c.detalle ? ` (${c.detalle})` : ""}`).join("\n")
                    : "  (sin candidatos)";
                return `Línea ${i + 1} [${l.tipo}]: ${l.pedido}\n${lista}`;
            })
            .join("\n\n");

        try {
            const paso2 = await iaJson<{ elecciones: EleccionIa[] }>({
                modulo: "COTIZACION_IA_CATALOGO",
                usuarioId,
                temperatura: 0,
                maxTokens: 1_200,
                esquema: ESQUEMA_ELECCION,
                mensajes: [
                    {
                        role: "system",
                        content: [
                            "Para cada línea indica TODOS los candidatos del catálogo que cumplen lo pedido (marca, modelo, características mínimas).",
                            "Usa solo claves de la lista de esa línea. Si ninguno calza (otro modelo, otro tipo de equipo o servicio, no cumple un mínimo), deja la lista vacía.",
                            "Es preferible una lista vacía a un ítem equivocado. Responde una entrada por línea.",
                            "Una característica exigida (generación, RAM, almacenamiento, pantalla, potencia, etc.) solo cuenta si aparece ESCRITA en el nombre o el detalle del candidato.",
                            "Puedes deducirla de un código escrito (i5-1035G1 → 10.ª generación; i7-8650U → 8.ª), pero NO de tu conocimiento del modelo comercial (EliteBook 840 G5, ProBook 640 G2): si el dato no está escrito, ese candidato NO cumple.",
                            "«Mínimo X», «X o superior», «al menos X» significan X o más: un i7 o i9 cumple «mínimo i5»; 16 GB cumple «mínimo 8 GB»; 512 GB cumple «mínimo 256 GB»; 11.ª generación cumple «mínimo 10.ª».",
                            "Si el pedido dice solo «i5» u «8 GB» sin «mínimo», se pide exactamente eso.",
                        ].join(" "),
                    },
                    { role: "user", content: anonimizarTexto(bloque) },
                ],
            });
            elecciones = paso2.elecciones ?? [];
        } catch (error) {
            // Si la elección falla, todas las líneas quedan como ítems libres: la propuesta sigue sirviendo.
            if (error instanceof IaNoDisponibleError) throw error;
            console.error("[IA] Cotización: falló la elección de catálogo:", error instanceof Error ? error.message : error);
        }
    }

    /* ---------- Armar ítems (precios desde el catálogo) ---------- */
    const items: ItemPropuestoIa[] = lineas.map((l, i): ItemPropuestoIa => {
        const permitidas = new Set((candidatosPorLinea[i] ?? []).map((c) => c.clave));
        const eleccion = elecciones.find((e) => e.linea === i + 1);
        const validas = new Set((eleccion?.validas ?? []).filter((c) => permitidas.has(c)));

        // Opciones del selector: primero las que cumplen, luego el resto; en cada grupo, de la más barata a la más cara.
        const alternativas = (candidatosPorLinea[i] ?? [])
            .map((c) => desdeCatalogo(c.clave, catalogo))
            .filter((a): a is AlternativaIa => a !== null)
            .map((a) => ({ ...a, cumple: validas.has(a.clave) }))
            .sort((a, b) => Number(validas.has(b.clave)) - Number(validas.has(a.clave)) || ordenPrecio(a.precio) - ordenPrecio(b.precio));

        // Desempate (decisión de Lel): entre las que cumplen, la más barata.
        const clave = alternativas.find((a) => validas.has(a.clave))?.clave ?? null;

        const rango = rangos[i] ?? null;
        // IVA indicado: el de la línea manda sobre el general; si no hay, la regla de siempre (productos con, servicios sin).
        const ivaLinea = l.conIVA ?? ivaGeneral;
        const textoRango = rango
            ? [rango.min !== null ? `desde $${Math.round(rango.min).toLocaleString("es-CL")}` : "", rango.max !== null ? `hasta $${Math.round(rango.max).toLocaleString("es-CL")}` : ""]
                .filter(Boolean)
                .join(" ")
            : "";
        const motivo = String(eleccion?.motivo ?? "").trim().slice(0, 200)
            || ((candidatosPorLinea[i] ?? []).length === 0
                ? rango
                    ? `Ningún producto del catálogo parecido está en el rango (${textoRango}).`
                    : "No hay nada parecido en el catálogo."
                : "");

        const base = {
            linea: i + 1,
            cantidad: l.cantidad,
            pedido: l.pedido,
            motivo,
            descuentoPorcentaje: l.descuentoPorcentaje,
            precioIndicado: l.precioUnitario !== null,
            alternativas,
            rango,
            ivaIndicado: ivaLinea !== null,
            descuentoMontoUnitario:
                l.descuentoMonto === null
                    ? null
                    : redondear(l.descuentoMontoPor === "LINEA" ? l.descuentoMonto / l.cantidad : l.descuentoMonto),
        };

        const elegida = clave ? alternativas.find((a) => a.clave === clave) : undefined;

        if (elegida) {
            const { cumple, ...datosElegida } = elegida;
            void cumple; // solo es para el selector
            return {
                ...base,
                ...datosElegida,
                origen: "CATALOGO",
                // El precio escrito por el técnico reemplaza al del catálogo.
                precio: l.precioUnitario ?? elegida.precio,
                tieneIVA: ivaLinea ?? elegida.tieneIVA,
            };
        }

        // Sin catálogo: ítem libre con el texto pedido, en $0 salvo que el técnico indicara el precio.
        return {
            ...base,
            clave: null,
            tipo: l.tipo,
            origen: "LIBRE",
            productoId: null,
            servicioId: null,
            nombre: l.pedido,
            descripcion: "",
            precio: l.precioUnitario ?? 0,
            precioCosto: null,
            porcGanancia: null,
            sku: null,
            imagen: null,
            tieneIVA: ivaLinea ?? l.tipo === "PRODUCTO",
        };
    });

    return {
        items,
        descuentoGeneralPorcentaje: descuentoGeneralPct,
        // Descuento general en pesos: solo si no hay uno en %, y el texto habla de descuento y de montos.
        descuentoGeneralMonto:
            descuentoGeneralPct === null && hayDescuento && hayPrecio
                ? numeroValido(paso1.descuentoGeneralMonto, 1, 10_000_000_000)
                : null,
        observaciones: String(paso1.observaciones ?? "").trim().slice(0, 500),
        ...datosCotizacion,
        categorias: Array.from(
            new Set(
                Array.from(catalogo.productos.values())
                    .map((p) => String(p.categoria ?? "").trim())
                    .filter(Boolean)
            )
        ).sort((a, b) => a.localeCompare(b, "es")),
    };
}