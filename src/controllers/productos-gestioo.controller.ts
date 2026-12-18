// src/controllers/productos-gestioo.controller.ts
import fs from "fs/promises";
import path from "path";
import type { Request, Response } from "express";
import cloudinary from "../config/cloudinary.js";
import { prismaBase as prisma } from "../lib/prisma.js";

import {
    revisarItem,
    cuerpoRespuestaRevision,
    verificarItemDesdeQuery,
} from "../service/tipo-item-gestioo.service.js";

/* ======================================
   HELPERS
====================================== */
/**
 * Convierte un valor recibido por la API a número decimal.
 *
 * Admite:
 * 140
 * 140.5
 * "140.5"
 * "140,5"
 */
function parseDecimalInput(
    value: unknown,
    fallback: number | null = null
): number | null {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return fallback;
    }

    if (typeof value === "number") {
        return Number.isFinite(value)
            ? value
            : fallback;
    }

    const normalized = String(value)
        .trim()
        .replace(",", ".");

    const parsed = Number(normalized);

    return Number.isFinite(parsed)
        ? parsed
        : fallback;
}

/**
 * Redondea valores monetarios manteniendo
 * como máximo dos decimales.
 */
function redondearDinero(
    value: number
): number {
    if (!Number.isFinite(value)) {
        return 0;
    }

    return Math.round(
        (value + Number.EPSILON) * 100
    ) / 100;
}

/**
 * Normaliza el margen sobre precio de venta.
 *
 * Debe estar entre 0% y 99.99%.
 */
function normalizarPorcentajeGanancia(
    value: unknown
): number | null {
    const parsed =
        parseDecimalInput(
            value,
            null
        );

    if (parsed === null) {
        return null;
    }

    return Math.min(
        99.99,
        Math.max(
            0,
            redondearDinero(parsed)
        )
    );
}

/**
 * Calcula el precio de venta utilizando
 * margen sobre precio de venta.
 *
 * Fórmula:
 * Precio Venta = Costo / (1 - Margen / 100)
 */
function calcularPrecioTotal(
    precioCosto: number | null,
    porcGanancia: number | null
): number | null {
    if (precioCosto === null) {
        return null;
    }

    if (porcGanancia === null) {
        return redondearDinero(
            precioCosto
        );
    }

    if (precioCosto <= 0) {
        return 0;
    }

    if (porcGanancia <= 0) {
        return redondearDinero(
            precioCosto
        );
    }

    const margenSeguro =
        Math.min(
            porcGanancia,
            99.99
        );

    const precioVenta =
        precioCosto /
        (
            1 -
            margenSeguro / 100
        );

    return redondearDinero(
        precioVenta
    );
}

/**
 * Mantiene el stock como entero no negativo.
 */
function normalizarStock(
    value: unknown,
    fallback = 0
): number {
    const parsed = parseDecimalInput(
        value,
        fallback
    );

    return Math.max(
        0,
        Math.trunc(
            parsed ?? fallback
        )
    );
}

function normalizarNombreProducto(value: string): string {
    return value.trim().replace(/\s+/g, " ");
}

// Categoría real: sin espacios de más. Vacía o «Sin categoría» (texto que antes
// se guardaba por defecto) se trata como «sin categoría» → null.
function normalizarCategoria(value: unknown): string | null {
    const limpia = String(value ?? "").trim().replace(/\s+/g, " ");
    if (!limpia) return null;

    const comparable = limpia
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();

    return comparable === "sin categoria" ? null : limpia;
}

// Para detectar duplicados: sin mayúsculas, tildes, signos ni espacios.
// «Cargador | HP 19.5v» = «Cargador HP 19,5V»; «Laptop.» = «Laptop»; «16 Gb» = «16GB».
function normalizarNombreComparacion(value: string): string {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
}

function mensajeDuplicado(
    producto: { id: number; nombre: string },
    otro = false
): string {
    return `Ya existe ${otro ? "otro producto activo" : "un producto activo"} con ese nombre: «${producto.nombre}» (PROD-${producto.id}). Usa ese producto o cambia el nombre (por ejemplo, agrega el modelo).`;
}

const MAX_DESCRIPCION_PRODUCTO = 150;

function normalizarDescripcionProducto(value: any): string {
    return String(value ?? "").trim().slice(0, MAX_DESCRIPCION_PRODUCTO);
}

async function buscarProductoDuplicadoPorNombre(
    nombre: string,
    productoIdExcluir?: number
) {
    const nombreComparacion = normalizarNombreComparacion(nombre);

    const productosActivos = await prisma.productoGestioo.findMany({
        where: {
            activo: true,
            ...(productoIdExcluir
                ? {
                    id: {
                        not: productoIdExcluir,
                    },
                }
                : {}),
        },
        select: {
            id: true,
            nombre: true,
            serie: true,
            stock: true,
            estado: true,
            activo: true,
        },
    });

    return productosActivos.find((producto) => {
        return normalizarNombreComparacion(producto.nombre) === nombreComparacion;
    });
}

/* ======================================
   SEED
====================================== */
export async function seedProductos(_req: Request, res: Response) {
    try {
        const filePath = path.resolve("prisma/productos_seed.json");
        const fileContent = await fs.readFile(filePath, "utf8");
        const productos = JSON.parse(fileContent);

        const data = productos.map((p: any) => {
            const precioCosto = Number(p.precio) || 0;
            const porcGanancia = p.porcGanancia != null ? Number(p.porcGanancia) : null;
            const precioTotal = calcularPrecioTotal(precioCosto, porcGanancia);

            return {
                nombre: p.nombre,
                descripcion: p.descripcion ?? null,
                categoria: p.categoria,
                serie: p.serie ?? null,
                // 👉 precio = COSTO REAL
                precio: precioCosto,
                stock: Number(p.stock) || 0,
                tipo: "producto",
                estado: p.estado ?? "disponible",
                activo: Boolean(p.activo),
                porcGanancia: porcGanancia,
                // 👉 precioTotal = VENTA FINAL
                precioTotal: precioTotal ?? precioCosto,
                imagen: p.imagen ?? null,
                publicId: p.publicId ?? null,
            };
        });

        const result = await prisma.productoGestioo.createMany({
            data,
            skipDuplicates: true,
        });

        return res.status(201).json({
            message: `Se insertaron ${result.count} productos correctamente.`,
        });
    } catch (error) {
        console.error("❌ Error:", error);
        return res.status(500).json({ error: "Error al poblar productos" });
    }
}

/* ======================================
   VERIFICAR TIPO (antes de guardar)
   GET /productos-gestioo/verificar-tipo?nombre=&categoria=&id=
====================================== */
export async function verificarTipoProducto(req: Request, res: Response) {
    try {
        const revision = await verificarItemDesdeQuery("producto", req.query as Record<string, unknown>);
        return res.json({ data: revision });
    } catch (error) {
        console.error("❌ Error al verificar tipo de producto:", error);
        return res.status(500).json({ error: "Error al verificar el producto" });
    }
}

/* ======================================
   CREATE PRODUCTO
====================================== */
export async function createProducto(req: Request, res: Response) {
    try {
        const {
            nombre,
            descripcion,

            /*
             * precio puede ser utilizado por el frontend
             * antiguo como precio de costo.
             */
            precio,

            /*
             * Campo explícito para costo.
             */
            precioCosto,

            /*
             * Precio final calculado o editado
             * manualmente desde el frontend.
             */
            precioTotal,

            categoria,
            stock,
            porcGanancia,
            imagen,
            serie,
            conIVA,
            confirmarTipo,
        } = req.body;

        const nombreLimpio = normalizarNombreProducto(String(nombre ?? ""));

        if (!nombreLimpio) {
            return res.status(400).json({
                error: "El nombre es obligatorio",
            });
        }

        const categoriaLimpia = normalizarCategoria(categoria);

        if (!categoriaLimpia) {
            return res.status(400).json({
                error: "La categoría es obligatoria",
                message: "La categoría es obligatoria",
            });
        }

        const productoDuplicado = await buscarProductoDuplicadoPorNombre(nombreLimpio);

        if (productoDuplicado) {
            const mensaje = mensajeDuplicado(productoDuplicado);
            return res.status(409).json({
                error: mensaje,
                message: mensaje,
                producto: productoDuplicado,
            });
        }

        // Producto ↔ servicio: categoría de servicios, mismo nombre que un servicio,
        // o nombre que parece de servicio (este último se puede confirmar con confirmarTipo).
        const revisionTipo = await revisarItem({
            tipo: "producto",
            nombre: nombreLimpio,
            categoria: categoriaLimpia,
            validarNombre: true,
            validarCategoria: true,
            revisarSospecha: confirmarTipo !== true,
        });
        const rechazoTipo = cuerpoRespuestaRevision(revisionTipo);
        if (rechazoTipo) return res.status(rechazoTipo.status).json(rechazoTipo.body);

        /*
 * Costo ingresado por el usuario.
 *
 * Se prioriza precioCosto para mantener
 * compatibilidad con el nuevo frontend.
 */
        const costoReal =
            parseDecimalInput(
                precioCosto ??
                precio,
                null
            );

        if (
            costoReal === null ||
            costoReal <= 0
        ) {
            return res.status(400).json({
                error:
                    "El precio de costo debe ser mayor a 0.",
            });
        }

        const costoRealRedondeado =
            redondearDinero(
                costoReal
            );

        const porcNumero =
            normalizarPorcentajeGanancia(
                porcGanancia
            );

        const aplicaIVA =
            conIVA === true ||
            conIVA === "true";

        /*
         * Cuando el costo ingresado incluye IVA,
         * se extrae el valor neto para calcular
         * la ganancia.
         */
        const costoBase =
            redondearDinero(
                aplicaIVA
                    ? costoRealRedondeado /
                    1.19
                    : costoRealRedondeado
            );

        /*
         * Se respeta primero el precio final enviado
         * por el frontend, porque puede haber sido
         * modificado manualmente por el usuario.
         *
         * Solo se recalcula cuando no fue enviado.
         */
        const precioTotalRecibido =
            parseDecimalInput(
                precioTotal,
                null
            );

        const precioVentaFinal =
            precioTotalRecibido !== null &&
                precioTotalRecibido > 0
                ? redondearDinero(
                    precioTotalRecibido
                )
                : calcularPrecioTotal(
                    costoBase,
                    porcNumero
                );

        // Crear producto
        const nuevo = await prisma.productoGestioo.create({
            data: {
                nombre:
                    nombreLimpio,

                descripcion:
                    normalizarDescripcionProducto(
                        descripcion
                    ),

                /*
                 * En la base de datos, precio representa
                 * el costo ingresado por el usuario.
                 */
                precio:
                    costoRealRedondeado,

                categoria:
                    categoriaLimpia,

                /*
                 * Stock sigue siendo un número entero.
                 */
                stock:
                    normalizarStock(
                        stock,
                        0
                    ),

                tipo:
                    "producto",

                estado:
                    "disponible",

                activo:
                    true,

                porcGanancia:
                    porcNumero,

                /*
                 * Precio de venta con hasta dos decimales.
                 */
                precioTotal:
                    precioVentaFinal,

                imagen:
                    imagen ?? null,

                serie:
                    serie || null,
            },
        });

        // Si no vino serie, generar una
        if (!serie) {
            const serieGenerada = `PROD-${nuevo.id.toString().padStart(4, "0")}`;
            const actualizado = await prisma.productoGestioo.update({
                where: { id: nuevo.id },
                data: { serie: serieGenerada },
            });
            return res.status(201).json({ data: actualizado });
        }

        return res.status(201).json({ data: nuevo });
    } catch (error: any) {
        console.error("❌ Error al crear producto:", error);
        return res.status(500).json({
            error: "Error al crear producto",
            details: error.message,
        });
    }
}

/* ======================================
   GET ALL
====================================== */
export async function getProductos(_req: Request, res: Response) {
    try {
        const productos = await prisma.productoGestioo.findMany({
            orderBy: { id: "asc" },
        });

        return res.json({ data: productos });
    } catch (error) {
        console.error("❌ Error:", error);
        return res.status(500).json({ error: "Error al obtener productos" });
    }
}

/* ======================================
   GET BY ID
====================================== */
export async function getProductoById(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);

        if (isNaN(id)) {
            return res.status(400).json({ error: "ID inválido" });
        }

        const producto = await prisma.productoGestioo.findUnique({ where: { id } });

        if (!producto) {
            return res.status(404).json({ error: "Producto no encontrado" });
        }

        return res.json({ data: producto });
    } catch (error) {
        console.error("❌ Error:", error);
        return res.status(500).json({ error: "Error al obtener producto" });
    }
}

/* ======================================
   UPDATE
====================================== */
export async function updateProducto(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);

        if (isNaN(id)) {
            return res.status(400).json({ error: "ID inválido" });
        }

        const existe = await prisma.productoGestioo.findUnique({ where: { id } });
        if (!existe) {
            return res.status(404).json({ error: "Producto no encontrado" });
        }

        const {
            nombre,
            descripcion,
            precio,
            precioCosto,
            precioTotal,
            categoria,
            stock,
            serie,
            porcGanancia,
            imagen,
            publicId,
            conIVA,
        } = req.body;

        const nombreLimpio = normalizarNombreProducto(String(nombre ?? ""));

        if (!nombreLimpio) {
            return res.status(400).json({
                error: "El nombre es obligatorio",
            });
        }

        // Solo si el nombre cambia: así un duplicado antiguo se puede editar (precio, stock…)
        // sin quedar bloqueado, y al renombrarlo sí se valida.
        const nombreCambia =
            normalizarNombreComparacion(nombreLimpio) !==
            normalizarNombreComparacion(existe.nombre ?? "");

        const productoDuplicado = nombreCambia
            ? await buscarProductoDuplicadoPorNombre(nombreLimpio, id)
            : undefined;

        if (productoDuplicado) {
            const mensaje = mensajeDuplicado(productoDuplicado, true);
            return res.status(409).json({
                error: mensaje,
                message: mensaje,
                producto: productoDuplicado,
            });
        }

        // Producto ↔ servicio: solo si cambia el nombre o la categoría.
        const categoriaNueva = normalizarCategoria(categoria);
        const revisionTipo = await revisarItem({
            tipo: "producto",
            nombre: nombreLimpio,
            categoria: categoriaNueva,
            validarNombre: nombreCambia,
            validarCategoria:
                !!categoriaNueva &&
                normalizarNombreComparacion(categoriaNueva) !==
                normalizarNombreComparacion(existe.categoria ?? ""),
            revisarSospecha: false,
        });
        const rechazoTipo = cuerpoRespuestaRevision(revisionTipo);
        if (rechazoTipo) return res.status(rechazoTipo.status).json(rechazoTipo.body);

        // COSTO REAL: priorizamos precioCosto, luego precio, luego lo que ya está en BD
        const costoReal =
            parseDecimalInput(
                precioCosto ??
                precio ??
                existe.precio,
                0
            ) ?? 0;

        if (costoReal <= 0) {
            return res.status(400).json({
                error:
                    "El precio de costo debe ser mayor a 0.",
            });
        }

        const costoRealRedondeado =
            redondearDinero(
                costoReal
            );

        const porcNumero =
            porcGanancia !== undefined &&
                porcGanancia !== null
                ? normalizarPorcentajeGanancia(
                    porcGanancia
                )
                : existe.porcGanancia;

        const aplicaIVA =
            conIVA === true ||
            conIVA === "true";

        const costoBase =
            redondearDinero(
                aplicaIVA
                    ? costoRealRedondeado /
                    1.19
                    : costoRealRedondeado
            );

        const precioTotalRecibido =
            parseDecimalInput(
                precioTotal,
                null
            );

        /*
         * Si el frontend envió un precio de venta,
         * se conserva. Si no lo envió, se recalcula.
         */
        const precioVentaFinal =
            precioTotalRecibido !== null &&
                precioTotalRecibido > 0
                ? redondearDinero(
                    precioTotalRecibido
                )
                : calcularPrecioTotal(
                    costoBase,
                    porcNumero
                );

        const data = {
            nombre:
                nombreLimpio,

            descripcion:
                descripcion !== undefined
                    ? normalizarDescripcionProducto(
                        descripcion
                    )
                    : normalizarDescripcionProducto(
                        existe.descripcion
                    ),

            precio:
                costoRealRedondeado,

            categoria:
                normalizarCategoria(categoria) ?? existe.categoria,

            stock:
                stock !== undefined &&
                    stock !== null
                    ? normalizarStock(
                        stock,
                        existe.stock ?? 0
                    )
                    : existe.stock,

            serie:
                serie || existe.serie,

            porcGanancia:
                porcNumero,

            precioTotal:
                precioVentaFinal,

            imagen:
                imagen === undefined ||
                    imagen === ""
                    ? existe.imagen
                    : imagen,

            publicId:
                publicId === undefined ||
                    publicId === ""
                    ? existe.publicId
                    : publicId,
        };

        const actualizado = await prisma.productoGestioo.update({
            where: { id },
            data,
        });

        return res.json({ data: actualizado });
    } catch (error: any) {
        console.error("❌ Error al actualizar producto:", error);
        return res.status(500).json({
            error: "Error al actualizar producto",
            details: error.message,
        });
    }
}

/* ======================================
   DELETE PRODUCTO + eliminar imagen Cloudinary
====================================== */
/* ======================================
   ACTIVAR / DESACTIVAR  (PATCH /:id/activo)
   Desactivar = deja de salir en el catálogo de cotizaciones;
   el registro y las cotizaciones existentes no cambian.
====================================== */
export async function cambiarEstadoProducto(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);

        if (isNaN(id)) {
            return res.status(400).json({ error: "ID inválido" });
        }

        const { activo } = req.body ?? {};

        if (typeof activo !== "boolean") {
            return res.status(400).json({ error: "Falta «activo» (true o false)" });
        }

        const producto = await prisma.productoGestioo.findUnique({
            where: { id },
            select: { id: true, nombre: true, activo: true },
        });

        if (!producto) {
            return res.status(404).json({ error: "Producto no encontrado" });
        }

        if (producto.activo === activo) {
            return res.json({ ok: true, data: producto });
        }

        // Al reactivar se aplica la misma regla de nombre duplicado que al crear/editar.
        if (activo) {
            const duplicado = await buscarProductoDuplicadoPorNombre(producto.nombre, id);

            if (duplicado) {
                return res.status(409).json({
                    error: mensajeDuplicado(duplicado, true),
                    duplicado: { id: duplicado.id, nombre: duplicado.nombre },
                });
            }
        }

        const actualizado = await prisma.productoGestioo.update({
            where: { id },
            data: { activo },
            select: { id: true, nombre: true, activo: true },
        });

        return res.json({ ok: true, data: actualizado });
    } catch (error: any) {
        console.error("❌ Error al cambiar estado del producto:", error);
        return res.status(500).json({
            error: "Error al cambiar el estado del producto",
            details: error.message,
        });
    }
}

export async function deleteProducto(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);

        if (isNaN(id)) {
            return res.status(400).json({ error: "ID inválido" });
        }

        // Buscar producto en BD
        const producto = await prisma.productoGestioo.findUnique({ where: { id } });

        if (!producto) {
            return res.status(404).json({ error: "Producto no encontrado" });
        }

        // No se borra si está en uso: la base no tiene claves foráneas reales
        // (relationMode = "prisma") y las cotizaciones quedarían apuntando a nada.
        const [items, trabajos, equipos, plantillaItems, plantillaCantidades] =
            await Promise.all([
                prisma.cotizacionItemGestioo.count({ where: { productoId: id } }),
                prisma.detalleTrabajoGestioo.count({ where: { productoId: id } }),
                prisma.equipo.count({ where: { productoId: id } }),
                prisma.cotizacionMasivaPlantillaItem.count({ where: { productoId: id } }),
                prisma.cotizacionMasivaPlantillaCantidad.count({ where: { productoId: id } }),
            ]);

        const plantillas = plantillaItems + plantillaCantidades;

        if (items + trabajos + equipos + plantillas > 0) {
            return res.status(409).json({
                error: `No se puede eliminar «${producto.nombre}» porque está en uso (${items} ítem(s) de cotización, ${trabajos} trabajo(s), ${equipos} equipo(s), ${plantillas} plantilla(s)).`,
                enUso: true,
                usos: { items, trabajos, equipos, plantillas },
            });
        }

        // Si tiene imagen en Cloudinary → eliminarla
        if (producto.publicId) {
            try {
                console.log("🗑 Eliminando imagen Cloudinary:", producto.publicId);
                const result = await cloudinary.uploader.destroy(producto.publicId);
                console.log("Cloudinary →", result);
            } catch (error) {
                console.warn("⚠ No se pudo eliminar imagen en Cloudinary:", error);
            }
        }

        // Eliminar producto de la BD
        await prisma.productoGestioo.delete({ where: { id } });

        return res.json({
            message: "Producto eliminado correctamente",
            deletedId: id,
        });
    } catch (error: any) {
        console.error("❌ Error al eliminar producto:", error);
        return res.status(500).json({
            error: "Error al eliminar producto",
            details: error.message,
        });
    }
}
