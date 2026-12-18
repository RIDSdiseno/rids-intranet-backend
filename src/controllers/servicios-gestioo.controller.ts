import type { Request, Response } from "express";
import { prismaBase as prisma } from "../lib/prisma.js";

import {
  revisarItem,
  cuerpoRespuestaRevision,
  verificarItemDesdeQuery,
  claveNombre,
} from "../service/tipo-item-gestioo.service.js";

// Categoría real: sin espacios de más. Vacía o «Sin categoría» → null.
function normalizarCategoria(value: unknown): string | null {
  const limpia = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!limpia) return null;

  const comparable = limpia
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  return comparable === "sin categoria" ? null : limpia;
}

//  Obtener todos los servicios
export async function getServicios(_req: Request, res: Response) {
  try {
    const servicios = await prisma.servicioGestioo.findMany({
      orderBy: { id: "asc" }
    });

    res.json({ data: servicios });
  } catch (error) {
    console.error("❌ Error al obtener servicios:", error);
    res.status(500).json({ error: "Error al obtener servicios" });
  }
}

//  Obtener servicio por ID
export async function getServicioById(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);

    if (isNaN(id) || id <= 0) {
      return res.status(400).json({ error: "ID de servicio inválido" });
    }

    const servicio = await prisma.servicioGestioo.findUnique({
      where: { id }
    });

    if (!servicio) return res.status(404).json({ error: "Servicio no encontrado" });

    return res.json({ data: servicio });
  } catch (error) {
    console.error("❌ Error al obtener servicio:", error);
    res.status(500).json({ error: "Error al obtener servicio" });
  }
  return res.status(500).json({        // RETURN OBLIGATORIO
    error: "Error al obtener servicio",
  });
}

//  Verificar tipo antes de guardar
//  GET /servicios-gestioo/verificar-tipo?nombre=&categoria=&id=
export async function verificarTipoServicio(req: Request, res: Response) {
  try {
    const revision = await verificarItemDesdeQuery("servicio", req.query as Record<string, unknown>);
    return res.json({ data: revision });
  } catch (error) {
    console.error("❌ Error al verificar tipo de servicio:", error);
    return res.status(500).json({ error: "Error al verificar el servicio" });
  }
}

//  Crear servicio
export async function createServicio(req: Request, res: Response) {
  try {
    const {
      nombre,
      descripcion,
      precio,
      categoria,
      duracionHoras,
      entidadId,
      confirmarTipo,
    } = req.body;

    if (!nombre || nombre.trim() === "") {
      return res.status(400).json({ error: "El nombre es obligatorio" });
    }

    const categoriaLimpia = normalizarCategoria(categoria);

    if (!categoriaLimpia) {
      return res.status(400).json({ error: "La categoría es obligatoria" });
    }

    // Servicio ↔ producto: categoría que no es de servicios, mismo nombre que un producto,
    // o nombre que parece de producto (este último se puede confirmar con confirmarTipo).
    const revisionTipo = await revisarItem({
      tipo: "servicio",
      nombre: nombre.trim(),
      categoria: categoriaLimpia,
      validarNombre: true,
      validarCategoria: true,
      revisarSospecha: confirmarTipo !== true,
    });
    const rechazoTipo = cuerpoRespuestaRevision(revisionTipo);
    if (rechazoTipo) return res.status(rechazoTipo.status).json(rechazoTipo.body);

    const nuevoServicio = await prisma.servicioGestioo.create({
      data: {
        nombre: nombre.trim(),
        descripcion: descripcion ? descripcion.trim() : null,
        precio: precio !== undefined ? Number(precio) : null,
        categoria: categoriaLimpia,
        duracionHoras:
          duracionHoras !== undefined ? Number(duracionHoras) : null,
        entidadId: entidadId ? Number(entidadId) : null,

        // defaults del schema
        tipo: "servicio",
        estado: "disponible",
        activo: true,
      },
    });

    return res.status(201).json({ data: nuevoServicio });
  } catch (error: any) {
    console.error("❌ Error al crear servicio:", error);

    return res.status(500).json({
      error: "Error al crear servicio",
      details:
        process.env.NODE_ENV === "development"
          ? error.message
          : undefined,
    });
  }
}

//  Actualizar servicio
export async function updateServicio(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);

    if (isNaN(id) || id <= 0) {
      return res.status(400).json({ error: "ID de servicio inválido" });
    }

    const existe = await prisma.servicioGestioo.findUnique({
      where: { id },
    });

    if (!existe) {
      return res.status(404).json({ error: "Servicio no encontrado" });
    }

    const {
      nombre,
      descripcion,
      precio,
      categoria,
      duracionHoras,
      estado,
      activo,
      entidadId,
    } = req.body;

    if (!nombre || nombre.trim() === "") {
      return res.status(400).json({ error: "El nombre es obligatorio" });
    }

    // Servicio ↔ producto: solo si cambia el nombre o la categoría.
    const categoriaNueva = normalizarCategoria(categoria);
    const revisionTipo = await revisarItem({
      tipo: "servicio",
      nombre: nombre.trim(),
      categoria: categoriaNueva,
      validarNombre: claveNombre(nombre) !== claveNombre(existe.nombre),
      validarCategoria:
        !!categoriaNueva && claveNombre(categoriaNueva) !== claveNombre(existe.categoria),
      revisarSospecha: false,
    });
    const rechazoTipo = cuerpoRespuestaRevision(revisionTipo);
    if (rechazoTipo) return res.status(rechazoTipo.status).json(rechazoTipo.body);

    const servicioActualizado = await prisma.servicioGestioo.update({
      where: { id },
      data: {
        nombre: nombre.trim(),
        descripcion: descripcion ? descripcion.trim() : null,
        precio: precio !== undefined ? Number(precio) : null,
        categoria: normalizarCategoria(categoria) ?? existe.categoria,
        duracionHoras:
          duracionHoras !== undefined ? Number(duracionHoras) : null,
        estado: estado || existe.estado,
        activo: typeof activo === "boolean" ? activo : existe.activo,
        entidadId: entidadId ? Number(entidadId) : null,
      },
    });

    return res.json({ data: servicioActualizado });
  } catch (error: any) {
    console.error("❌ Error al actualizar servicio:", error);

    return res.status(500).json({
      error: "Error al actualizar servicio",
      details:
        process.env.NODE_ENV === "development"
          ? error.message
          : undefined,
    });
  }
}

//  Eliminar servicio
//  Activar / desactivar servicio (PATCH /:id/activo)
//  Desactivar = deja de salir en cotizaciones nuevas; el registro no cambia.
export async function cambiarEstadoServicio(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);

    if (isNaN(id) || id <= 0) {
      return res.status(400).json({ error: "ID de servicio inválido" });
    }

    const { activo } = req.body ?? {};

    if (typeof activo !== "boolean") {
      return res.status(400).json({ error: "Falta «activo» (true o false)" });
    }

    const existe = await prisma.servicioGestioo.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!existe) {
      return res.status(404).json({ error: "Servicio no encontrado" });
    }

    const actualizado = await prisma.servicioGestioo.update({
      where: { id },
      data: { activo },
      select: { id: true, nombre: true, activo: true },
    });

    return res.json({ ok: true, data: actualizado });
  } catch (error: any) {
    console.error("❌ Error al cambiar estado del servicio:", error);
    return res.status(500).json({ error: "Error al cambiar el estado del servicio" });
  }
}

//  Eliminar servicio: solo si no está en órdenes de taller
//  (la base no tiene claves foráneas reales: relationMode = "prisma").
export async function deleteServicio(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);

    if (isNaN(id) || id <= 0) {
      return res.status(400).json({ error: "ID de servicio inválido" });
    }

    const servicio = await prisma.servicioGestioo.findUnique({
      where: { id },
      select: { id: true, nombre: true },
    });

    if (!servicio) {
      return res.status(404).json({ error: "Servicio no encontrado" });
    }

    const trabajos = await prisma.detalleTrabajoGestioo.count({
      where: { servicioId: id },
    });

    if (trabajos > 0) {
      return res.status(409).json({
        error: `No se puede eliminar «${servicio.nombre}» porque está en ${trabajos} orden(es) de taller.`,
        enUso: true,
        usos: { trabajos },
      });
    }

    await prisma.servicioGestioo.delete({ where: { id } });

    return res.json({
      message: "✅ Servicio eliminado correctamente",
      data: { id },
    });
  } catch (error: any) {
    console.error("❌ Error al eliminar servicio:", error);
    return res.status(500).json({ error: "Error al eliminar servicio" });
  }
}