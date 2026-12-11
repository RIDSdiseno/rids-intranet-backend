// src/service/ia/cotizacion-ia.service.ts
// Arma una propuesta de ítems de cotización a partir de las indicaciones del técnico.
//
// Flujo (la IA nunca pone precios por su cuenta):
//   1. La IA separa las indicaciones en líneas: tipo, qué se pide, cantidad, y el precio
//      o el descuento SOLO si el técnico los escribió.
//   2. El código busca candidatos en el catálogo (productos y servicios activos).
//   3. La IA elige, por línea, un candidato o «ninguno», con un motivo.
//   4. El código arma los ítems con los precios del catálogo. Si el técnico indicó un precio,
//      se usa ese y se marca. Lo que no está en el catálogo queda como ítem libre en $0.
//
// No guarda nada: devuelve una propuesta que el técnico revisa y agrega a la cotización.

import { prisma } from "../../lib/prisma.js";
import { anonimizarTexto, iaJson, IaNoDisponibleError } from "./ia-cliente.service.js";

export const MAX_CHARS_INDICACIONES = 1_500;
const MAX_LINEAS = 25;
const MAX_CANDIDATOS = 6;

export class CotizacionIaLimiteUsuarioError extends Error { }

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
};

export type ResultadoCotizacionIa = {
    items: ItemPropuestoIa[];
    descuentoGeneralPorcentaje: number | null;
    observaciones: string;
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

/** Los candidatos más parecidos a la línea (preferencia por el tipo pedido, sin excluir el otro). */
function candidatosParaLinea(todos: Candidato[], busqueda: string, tipo: "PRODUCTO" | "SERVICIO") {
    const claves = tokens(busqueda);
    if (claves.length === 0) return [];

    return todos
        .map((c) => {
            let puntos = 0;
            for (const t of claves) {
                if (c.textoNombre.includes(t)) puntos += 2;
                else if (c.textoResto.includes(t)) puntos += 1;
            }
            if (puntos > 0 && c.tipo === tipo) puntos += 0.5;
            return { c, puntos };
        })
        .filter((x) => x.puntos >= 2)
        .sort((a, b) => b.puntos - a.puntos)
        .slice(0, MAX_CANDIDATOS)
        .map((x) => x.c);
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
};

const ESQUEMA_LINEAS = {
    name: "lineas_cotizacion",
    schema: {
        type: "object",
        additionalProperties: false,
        required: ["lineas", "descuentoGeneralPorcentaje", "observaciones"],
        properties: {
            lineas: {
                type: "array",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["tipo", "pedido", "busqueda", "cantidad", "precioUnitario", "descuentoPorcentaje"],
                    properties: {
                        tipo: { type: "string", enum: ["PRODUCTO", "SERVICIO"] },
                        pedido: { type: "string", description: "Lo que pidió el técnico para esta línea, en pocas palabras." },
                        busqueda: { type: "string", description: "Palabras clave para buscar en el catálogo (marca, modelo, tipo de equipo o servicio)." },
                        cantidad: { type: "integer" },
                        precioUnitario: {
                            type: ["number", "null"],
                            description: "Precio unitario en pesos chilenos SOLO si el técnico lo escribió para esta línea; si no, null.",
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
            observaciones: {
                type: "string",
                description: "Indicaciones que no son ítems (plazos, condiciones). Vacío si no hay.",
            },
        },
    },
};

/* =========================================================
   PASO 2: elegir del catálogo
========================================================= */

type EleccionIa = { linea: number; eleccion: string; motivo: string };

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
                    required: ["linea", "eleccion", "motivo"],
                    properties: {
                        linea: { type: "integer" },
                        eleccion: { type: "string", description: "Clave del candidato (P12, S4) o NINGUNO." },
                        motivo: { type: "string", description: "Por qué ese candidato o por qué ninguno, en una frase." },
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

function redondear(n: number) {
    return Math.round(n * 100) / 100;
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
        observaciones: string;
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
                    "Un descuento que aplica a todo va en descuentoGeneralPorcentaje, no repetido por línea.",
                ].join(" "),
            },
            { role: "user", content: anonimizarTexto(indicaciones) },
        ],
    });

    const hayPrecio = textoIndicaPrecio(indicaciones);
    const hayDescuento = textoIndicaDescuento(indicaciones);

    const lineas = (paso1.lineas ?? [])
        .slice(0, MAX_LINEAS)
        .map((l) => ({
            tipo: l.tipo === "SERVICIO" ? ("SERVICIO" as const) : ("PRODUCTO" as const),
            pedido: String(l.pedido ?? "").trim().slice(0, 200) || "Ítem",
            busqueda: String(l.busqueda ?? l.pedido ?? "").trim().slice(0, 200),
            cantidad: Math.max(1, Math.min(9_999, Math.round(numeroValido(l.cantidad, 1, 9_999) ?? 1))),
            precioUnitario: hayPrecio ? numeroValido(l.precioUnitario, 1, 10_000_000_000) : null,
            descuentoPorcentaje: hayDescuento ? numeroValido(l.descuentoPorcentaje, 0.01, 100) : null,
        }));

    if (lineas.length === 0) {
        return {
            items: [],
            descuentoGeneralPorcentaje: null,
            observaciones: String(paso1.observaciones ?? "").trim(),
        };
    }

    /* ---------- Paso 2 ---------- */
    const catalogo = await cargarCatalogo();
    const candidatosPorLinea = lineas.map((l) => candidatosParaLinea(catalogo.candidatos, `${l.busqueda} ${l.pedido}`, l.tipo));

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
                            "Para cada línea elige el candidato del catálogo que corresponde a lo pedido, o NINGUNO.",
                            "Elige solo claves de la lista de esa línea. Si ninguno calza bien (otro modelo, otro tipo de equipo o servicio), responde NINGUNO.",
                            "Es preferible NINGUNO a un ítem equivocado. Responde una elección por línea.",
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
        const clave = eleccion && permitidas.has(eleccion.eleccion) ? eleccion.eleccion : null;
        const motivo = String(eleccion?.motivo ?? "").trim().slice(0, 200)
            || ((candidatosPorLinea[i] ?? []).length === 0 ? "No hay nada parecido en el catálogo." : "");

        const base = {
            linea: i + 1,
            cantidad: l.cantidad,
            pedido: l.pedido,
            motivo,
            descuentoPorcentaje: l.descuentoPorcentaje,
            precioIndicado: l.precioUnitario !== null,
        };

        if (clave?.startsWith("P")) {
            const p = catalogo.productos.get(Number(clave.slice(1)));
            if (p) {
                const precioCatalogo = redondear(Number(p.precioTotal ?? p.precio ?? 0) || 0);
                return {
                    ...base,
                    tipo: "PRODUCTO",
                    origen: "CATALOGO",
                    productoId: p.id,
                    servicioId: null,
                    nombre: p.nombre,
                    descripcion: p.descripcion ?? "",
                    precio: l.precioUnitario ?? precioCatalogo,
                    precioCosto: redondear(Number(p.precio ?? 0) || 0),
                    porcGanancia: p.porcGanancia ?? null,
                    sku: p.serie ?? null,
                    imagen: p.imagen ?? null,
                    tieneIVA: true,
                };
            }
        }

        if (clave?.startsWith("S")) {
            const s = catalogo.servicios.get(Number(clave.slice(1)));
            if (s) {
                return {
                    ...base,
                    tipo: "SERVICIO",
                    origen: "CATALOGO",
                    productoId: null,
                    servicioId: s.id,
                    nombre: s.nombre,
                    descripcion: s.descripcion ?? "",
                    precio: l.precioUnitario ?? redondear(Number(s.precio ?? 0) || 0),
                    precioCosto: null,
                    porcGanancia: null,
                    sku: null,
                    imagen: null,
                    tieneIVA: false,
                };
            }
        }

        // Sin catálogo: ítem libre con el texto pedido, en $0 salvo que el técnico indicara el precio.
        return {
            ...base,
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
            tieneIVA: l.tipo === "PRODUCTO",
        };
    });

    return {
        items,
        descuentoGeneralPorcentaje: hayDescuento ? numeroValido(paso1.descuentoGeneralPorcentaje, 0.01, 100) : null,
        observaciones: String(paso1.observaciones ?? "").trim().slice(0, 500),
    };
}