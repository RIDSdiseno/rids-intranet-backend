// src/service/tipo-item-gestioo.service.ts
// Control para que los productos no se creen como servicios y al revés.
//
// Reglas fijas (bloquean):
//   1. Mismo nombre en la otra tabla: no se crea un producto si ya existe un servicio
//      activo con ese nombre (y al revés).
//   2. Categorías separadas: un producto no puede usar «Servicios» ni una categoría de
//      servicios; un servicio solo puede usar las categorías de servicios que ya existen.
//
// Aviso (se puede confirmar): si el nombre trae palabras típicas de la otra tabla
// («Reparación…» como producto, «Disco SSD 480GB» como servicio), el backend responde
// 409 con code POSIBLE_SERVICIO / POSIBLE_PRODUCTO, salvo que llegue confirmarTipo: true.
// Solo se revisa al crear; al editar se validan las reglas fijas cuando cambia el nombre
// o la categoría.
import { prismaBase as prisma } from "../lib/prisma.js";

export type TipoItem = "producto" | "servicio";

export interface BloqueoItem {
    status: 400 | 409;
    code: "EXISTE_COMO_SERVICIO" | "EXISTE_COMO_PRODUCTO" | "CATEGORIA_DE_SERVICIO" | "CATEGORIA_NO_VALIDA";
    mensaje: string;
    item?: { id: number; nombre: string };
}

export interface SospechaItem {
    code: "POSIBLE_SERVICIO" | "POSIBLE_PRODUCTO";
    tipoProbable: TipoItem;
    pistas: string[];
    mensaje: string;
}

export interface RevisionItem {
    bloqueo: BloqueoItem | null;
    sospecha: SospechaItem | null;
}

/* ======================================
   NORMALIZACIÓN
====================================== */

// Minúsculas, sin tildes, signos como espacio y espacios simples.
function textoBase(value: unknown): string {
    return String(value ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

// Igual que el control de duplicados de productos: sin tildes, signos ni espacios.
export function claveNombre(value: unknown): string {
    return textoBase(value).replace(/\s+/g, "");
}

function claveCategoria(value: unknown): string {
    return textoBase(value);
}

/* ======================================
   PALABRAS TÍPICAS DE CADA TABLA
   (se escriben como se muestran; la comparación ignora tildes y mayúsculas,
   y acepta el plural: «reparaciones», «horas técnicas»)
====================================== */

const PISTAS_SERVICIO = [
    "reparación", "reparar", "mantención", "mantenimiento", "instalación", "instalar",
    "desinstalación", "reinstalación", "configuración", "configurar", "visita",
    "mano de obra", "hora técnica", "hora hombre", "traslado", "despacho", "flete",
    "retiro", "arriendo", "arrendamiento", "soporte técnico", "soporte remoto",
    "soporte en terreno", "asesoría", "diagnóstico", "revisión", "formateo", "formatear",
    "respaldo", "migración", "puesta en marcha", "cableado", "capacitación", "servicio",
    "implementación", "recuperación de datos", "levantamiento", "limpieza", "montaje",
    "cambio de", "reemplazo de", "actualización de",
];

const PISTAS_PRODUCTO = [
    "notebook", "laptop", "computador", "pc", "desktop", "all in one", "monitor",
    "pantalla", "disco", "ssd", "hdd", "nvme", "memoria", "ram", "teclado", "mouse",
    "cable", "cargador", "batería", "impresora", "multifuncional", "tóner", "cartucho",
    "tinta", "router", "switch", "access point", "cámara", "licencia", "adaptador",
    "fuente de poder", "procesador", "pendrive", "ups", "kit", "repuesto", "placa madre",
    "tarjeta", "audífono", "parlante", "celular", "smartphone", "tablet", "dvr", "nvr",
    "rack", "patch cord", "conector", "hub", "docking", "antivirus", "office", "windows",
    "servidor", "gabinete", "webcam", "micrófono", "proyector", "teléfono",
];

// Capacidades y medidas: «480GB», «1 TB», «65W», «15,6 pulgadas».
const REGEX_MEDIDA = /\b\d+(?:[.,]\d+)?\s?(?:gb|tb|mb|ghz|mhz|w|mah|pulgadas|pulg)\b/;

function regexPista(pista: string): RegExp {
    // Cada palabra admite plural (s / es); entre palabras, uno o más espacios.
    const palabras = textoBase(pista).split(" ");
    const cuerpo = palabras.map((p) => `${p}(?:es|s)?`).join("\\s+");
    return new RegExp(`\\b${cuerpo}\\b`);
}

const REGLAS_SERVICIO = PISTAS_SERVICIO.map((p) => ({ pista: p, regex: regexPista(p) }));
const REGLAS_PRODUCTO = PISTAS_PRODUCTO.map((p) => ({ pista: p, regex: regexPista(p) }));

interface Coincidencias {
    pistas: string[];
    primeraPosicion: number; // posición de la primera coincidencia (Infinity si no hay)
}

function buscarPistas(texto: string, tipo: TipoItem): Coincidencias {
    const reglas = tipo === "servicio" ? REGLAS_SERVICIO : REGLAS_PRODUCTO;
    const pistas: string[] = [];
    let primeraPosicion = Infinity;

    for (const { pista, regex } of reglas) {
        const m = regex.exec(texto);
        if (m) {
            pistas.push(pista);
            primeraPosicion = Math.min(primeraPosicion, m.index);
        }
    }

    if (tipo === "producto") {
        const m = REGEX_MEDIDA.exec(texto);
        if (m) {
            pistas.push(m[0].replace(/\s+/g, "").toUpperCase());
            primeraPosicion = Math.min(primeraPosicion, m.index);
        }
    }

    return { pistas, primeraPosicion };
}

/**
 * Tipo que sugiere el nombre, o null si no se puede saber.
 * Si trae palabras de ambos, manda la que aparece primero:
 * «Instalación de disco SSD» → servicio; «Kit de limpieza» → producto.
 */
export function tipoProbablePorNombre(nombre: string): { tipo: TipoItem; pistas: string[] } | null {
    const texto = textoBase(nombre);
    if (!texto) return null;

    const serv = buscarPistas(texto, "servicio");
    const prod = buscarPistas(texto, "producto");

    if (!serv.pistas.length && !prod.pistas.length) return null;
    if (serv.primeraPosicion === prod.primeraPosicion) return null;

    return serv.primeraPosicion < prod.primeraPosicion
        ? { tipo: "servicio", pistas: serv.pistas }
        : { tipo: "producto", pistas: prod.pistas };
}

function sospechaTipo(tipo: TipoItem, nombre: string): SospechaItem | null {
    const probable = tipoProbablePorNombre(nombre);
    if (!probable || probable.tipo === tipo) return null;

    const contiene = probable.pistas.slice(0, 3).map((p) => `«${p}»`).join(", ");

    if (tipo === "producto") {
        return {
            code: "POSIBLE_SERVICIO",
            tipoProbable: "servicio",
            pistas: probable.pistas,
            mensaje: `El nombre parece de un servicio (contiene ${contiene}). Los servicios se crean en Servicios o con «Nuevo servicio» en la cotización. ¿Seguro que es un producto?`,
        };
    }

    return {
        code: "POSIBLE_PRODUCTO",
        tipoProbable: "producto",
        pistas: probable.pistas,
        mensaje: `El nombre parece de un producto (contiene ${contiene}). Los productos se crean en Productos o con «Nuevo producto» en la cotización. ¿Seguro que es un servicio?`,
    };
}

/* ======================================
   REGLAS FIJAS
====================================== */

async function buscarEnOtraTabla(tipo: TipoItem, nombre: string): Promise<BloqueoItem | null> {
    const clave = claveNombre(nombre);
    if (!clave) return null;

    if (tipo === "producto") {
        const servicios = await prisma.servicioGestioo.findMany({
            where: { activo: true },
            select: { id: true, nombre: true },
        });
        const s = servicios.find((x) => claveNombre(x.nombre) === clave);
        if (!s) return null;

        return {
            status: 409,
            code: "EXISTE_COMO_SERVICIO",
            item: s,
            mensaje: `Ya existe un servicio activo con ese nombre: «${s.nombre}» (SERV-${String(s.id).padStart(4, "0")}). Si es un servicio, úsalo desde Servicios; si es un producto, cambia el nombre (por ejemplo, agrega marca o modelo).`,
        };
    }

    const productos = await prisma.productoGestioo.findMany({
        where: { activo: true },
        select: { id: true, nombre: true },
    });
    const p = productos.find((x) => claveNombre(x.nombre) === clave);
    if (!p) return null;

    return {
        status: 409,
        code: "EXISTE_COMO_PRODUCTO",
        item: p,
        mensaje: `Ya existe un producto activo con ese nombre: «${p.nombre}» (PROD-${p.id}). Si es un producto, úsalo desde Productos; si es un servicio, cambia el nombre.`,
    };
}

// Categorías que hoy usan los servicios (activos o no), con su texto original.
async function categoriasDeServicios(): Promise<Map<string, string>> {
    const filas = await prisma.servicioGestioo.findMany({
        where: { categoria: { not: null } },
        select: { categoria: true },
        distinct: ["categoria"],
    });

    const mapa = new Map<string, string>();
    for (const f of filas) {
        const clave = claveCategoria(f.categoria);
        if (clave && clave !== "sin categoria" && !mapa.has(clave)) {
            mapa.set(clave, String(f.categoria).trim());
        }
    }
    return mapa;
}

async function validarCategoria(tipo: TipoItem, categoria: string): Promise<BloqueoItem | null> {
    const clave = claveCategoria(categoria);
    if (!clave) return null; // «obligatoria» lo valida cada controlador

    const deServicios = await categoriasDeServicios();

    if (tipo === "producto") {
        if (clave === "servicio" || clave === "servicios" || deServicios.has(clave)) {
            return {
                status: 400,
                code: "CATEGORIA_DE_SERVICIO",
                mensaje: `«${categoria}» es una categoría de servicios. Elige una categoría de productos; si es un servicio, créalo en Servicios.`,
            };
        }
        return null;
    }

    // Servicio: solo categorías de servicios existentes (si aún no hay ninguna, se permite).
    if (deServicios.size && !deServicios.has(clave)) {
        const lista = [...deServicios.values()].sort((a, b) => a.localeCompare(b, "es")).join(", ");
        return {
            status: 400,
            code: "CATEGORIA_NO_VALIDA",
            mensaje: `«${categoria}» no es una categoría de servicios. Usa una de estas: ${lista}.`,
        };
    }
    return null;
}

/* ======================================
   REVISIÓN COMPLETA
====================================== */

export async function revisarItem(opts: {
    tipo: TipoItem;
    nombre: string;
    categoria: string | null;
    validarNombre: boolean;    // regla 1 (crear, o editar cambiando el nombre)
    validarCategoria: boolean; // regla 2 (crear, o editar cambiando la categoría)
    revisarSospecha: boolean;  // aviso por palabras (solo al crear)
}): Promise<RevisionItem> {
    if (opts.validarCategoria && opts.categoria) {
        const bloqueo = await validarCategoria(opts.tipo, opts.categoria);
        if (bloqueo) return { bloqueo, sospecha: null };
    }

    if (opts.validarNombre) {
        const bloqueo = await buscarEnOtraTabla(opts.tipo, opts.nombre);
        if (bloqueo) return { bloqueo, sospecha: null };
    }

    return {
        bloqueo: null,
        sospecha: opts.revisarSospecha ? sospechaTipo(opts.tipo, opts.nombre) : null,
    };
}

/**
 * Para GET /productos-gestioo/verificar-tipo y GET /servicios-gestioo/verificar-tipo
 * (query: nombre, categoria, id). Con id se revisa como edición.
 */
export async function verificarItemDesdeQuery(
    tipo: TipoItem,
    query: Record<string, unknown>
): Promise<RevisionItem> {
    const nombre = String(query.nombre ?? "").trim();
    const categoria = String(query.categoria ?? "").trim() || null;
    const id = Number(query.id);

    if (!nombre) return { bloqueo: null, sospecha: null };

    if (Number.isInteger(id) && id > 0) {
        const existente =
            tipo === "producto"
                ? await prisma.productoGestioo.findUnique({ where: { id }, select: { nombre: true, categoria: true } })
                : await prisma.servicioGestioo.findUnique({ where: { id }, select: { nombre: true, categoria: true } });

        return revisarItem({
            tipo,
            nombre,
            categoria,
            validarNombre: claveNombre(nombre) !== claveNombre(existente?.nombre),
            validarCategoria: !!categoria && claveCategoria(categoria) !== claveCategoria(existente?.categoria),
            revisarSospecha: false,
        });
    }

    return revisarItem({
        tipo,
        nombre,
        categoria,
        validarNombre: true,
        validarCategoria: true,
        revisarSospecha: true,
    });
}

/** Respuesta HTTP estándar para un bloqueo o un aviso no confirmado. */
export function cuerpoRespuestaRevision(revision: RevisionItem) {
    if (revision.bloqueo) {
        const b = revision.bloqueo;
        return {
            status: b.status,
            body: { error: b.mensaje, message: b.mensaje, code: b.code, item: b.item ?? null },
        };
    }
    if (revision.sospecha) {
        const s = revision.sospecha;
        return {
            status: 409,
            body: {
                error: s.mensaje,
                message: s.mensaje,
                code: s.code,
                requiereConfirmacion: true,
                pistas: s.pistas,
            },
        };
    }
    return null;
}