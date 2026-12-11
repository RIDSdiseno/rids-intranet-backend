// src/controllers/detalle-trabajo-gestioo.controller.ts
// Controlador para manejo de detalles de trabajo, con funciones para crear, obtener, actualizar y eliminar detalles de trabajo, así como generar cotizaciones desde órdenes. Utiliza Prisma para acceso a base de datos y tiene lógica robusta para validación y manejo de errores.
import type { Request, Response } from "express";
import { EstadoEquipo, DestinoEquipoTaller } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

const ESTADOS_EQUIPO_VALIDOS = Object.values(EstadoEquipo);

const DESTINOS_EQUIPO_TALLER_VALIDOS = Object.values(DestinoEquipoTaller);

function estadoEquipoPorArea(area?: string | null): EstadoEquipo | null {
    if (area === "ENTRADA") return EstadoEquipo.EN_RIDS;
    if (area === "REPARACION") return EstadoEquipo.EN_RIDS;
    if (area === "SALIDA") return EstadoEquipo.ACTIVO;

    return null;
}

/* Destinos de taller que implican que el equipo se vendió */
const DESTINOS_VENTA = new Set<string>([
    DestinoEquipoTaller.VENTA,
    DestinoEquipoTaller.VENTA_EMPRESA,
]);

/*
 * En una SALIDA con destino Venta o Venta empresa, el equipo queda VENDIDO.
 * Solo reemplaza el estado por defecto (ACTIVO o sin estado): si se eligió
 * otro estado a mano (ej. DADO_DE_BAJA), se respeta.
 */
function estadoEquipoSegunDestino(
    area: string | null | undefined,
    destino: string | null | undefined,
    estado: EstadoEquipo | null,
): EstadoEquipo | null {
    if (
        area === "SALIDA" &&
        destino &&
        DESTINOS_VENTA.has(destino) &&
        (!estado || estado === EstadoEquipo.ACTIVO)
    ) {
        return EstadoEquipo.VENDIDO;
    }

    return estado;
}

// Función para generar número de orden único por año, con formato "OT-YYYY-XXXX", donde XXXX es un contador secuencial que se reinicia cada año. Consulta la última orden creada para el año actual y genera el siguiente número en secuencia.
async function generarNumeroOrdenOT(): Promise<string> {
    const year = new Date().getFullYear();

    const ultimaOrden = await prisma.detalleTrabajoGestioo.findFirst({
        where: {
            numeroOrden: {
                startsWith: `OT-${year}-`
            }
        },
        orderBy: {
            id: "desc"
        }
    });

    let nuevoNumero = 1;

    if (ultimaOrden?.numeroOrden) {
        const partes = ultimaOrden.numeroOrden.split("-");
        const numeroActual = Number(partes[2]);
        nuevoNumero = numeroActual + 1;
    }

    return `OT-${year}-${String(nuevoNumero).padStart(4, "0")}`;
}


/* =====================================================
   CRUD: DETALLETRABAJOGESTIOO
===================================================== */

// Crear trabajo
export async function createDetalleTrabajo(req: Request, res: Response) {
    try {
        const data = req.body;

        if (data.tecnicoId) {
            const tecnico = await prisma.tecnico.findUnique({
                where: { id_tecnico: Number(data.tecnicoId) },
            });
            if (!tecnico) {
                return res.status(400).json({ error: "Técnico no válido" });
            }
        }

        let numeroOrden: string | null = null;

        /* Salida directa: SALIDA sin orden de entrada (el equipo no pasó por ingreso).
    Lleva su propio número OT y queda como su propio grupo. */
        const salidaDirecta = data.area === "SALIDA" && !data.ordenGrupoId;

        if (data.area === "ENTRADA" || salidaDirecta) {
            numeroOrden = await generarNumeroOrdenOT();
        }

        const fechaTrabajo = data.fecha ? new Date(data.fecha) : new Date();

        /* =====================================================
   VALIDAR ORDEN DE SALIDA
===================================================== */

        let ordenGrupoIdFinal: number | null = null;

        if (data.area === "SALIDA" && !salidaDirecta) {
            ordenGrupoIdFinal =
                data.ordenGrupoId
                    ? Number(data.ordenGrupoId)
                    : null;

            if (
                !ordenGrupoIdFinal ||
                !Number.isInteger(ordenGrupoIdFinal) ||
                ordenGrupoIdFinal <= 0
            ) {
                return res.status(400).json({
                    error:
                        "Una orden de SALIDA debe tener un ordenGrupoId válido.",
                });
            }

            const ordenOrigen =
                await prisma.detalleTrabajoGestioo.findUnique({
                    where: {
                        id: ordenGrupoIdFinal,
                    },

                    select: {
                        id: true,
                        area: true,
                        numeroOrden: true,
                        equipoId: true,
                    },
                });

            if (!ordenOrigen) {
                return res.status(404).json({
                    error:
                        `No existe la orden de origen #${ordenGrupoIdFinal}.`,
                });
            }

            if (ordenOrigen.area !== "ENTRADA") {
                return res.status(400).json({
                    error:
                        `La orden #${ordenGrupoIdFinal} no corresponde a una orden de ENTRADA.`,
                });
            }

            if (
                ordenOrigen.equipoId &&
                data.equipoId &&
                ordenOrigen.equipoId !== Number(data.equipoId)
            ) {
                return res.status(400).json({
                    error:
                        "El equipo de la salida no corresponde al equipo de la orden de entrada.",
                });
            }

            const salidaExistente =
                await prisma.detalleTrabajoGestioo.findFirst({
                    where: {
                        ordenGrupoId:
                            ordenGrupoIdFinal,

                        area:
                            "SALIDA",
                    },

                    select: {
                        id: true,
                        numeroOrden: true,
                        fecha: true,
                    },
                });

            if (salidaExistente) {
                return res.status(409).json({
                    error:
                        `La orden #${ordenGrupoIdFinal} ya tiene una salida registrada.`,

                    salidaExistenteId:
                        salidaExistente.id,

                    numeroOrden:
                        salidaExistente.numeroOrden,
                });
            }
        }

        // Resolver numeroOrden para areas distintas de ENTRADA
        if (data.area !== "ENTRADA" && data.ordenGrupoId) {
            const ordenGrupo = await prisma.detalleTrabajoGestioo.findUnique({
                where: { id: Number(data.ordenGrupoId) },
                select: { numeroOrden: true },
            });
            numeroOrden = ordenGrupo?.numeroOrden ?? null;
        }

        const equipoIdFinal = data.equipoId ? Number(data.equipoId) : null;

        const estadoEquipoSolicitado =
            data.estadoEquipo && ESTADOS_EQUIPO_VALIDOS.includes(data.estadoEquipo)
                ? (data.estadoEquipo as EstadoEquipo)
                : null;

        if (data.estadoEquipo && !estadoEquipoSolicitado) {
            return res.status(400).json({ error: "Estado de equipo no válido" });
        }

        // Si viene estadoEquipo del frontend usarlo, si no calcular por área
        const estadoEquipoFinal =
            estadoEquipoSolicitado ?? estadoEquipoPorArea(data.area);

        const destinoEquipoSolicitado =
            data.destinoEquipo &&
                DESTINOS_EQUIPO_TALLER_VALIDOS.includes(data.destinoEquipo)
                ? data.destinoEquipo
                : null;

        if (data.destinoEquipo && !destinoEquipoSolicitado) {
            return res.status(400).json({
                error: "Destino de equipo no válido",
            });
        }

        if (
            data.area === "SALIDA" &&
            (
                !destinoEquipoSolicitado ||
                destinoEquipoSolicitado === DestinoEquipoTaller.SIN_DEFINIR
            )
        ) {
            return res.status(400).json({
                error:
                    "Debe confirmar el destino del equipo antes de registrar la salida.",
            });
        }

        /* Detalle del trabajo: opcional en ENTRADA, obligatorio en SALIDA */
        const detalleTrabajo =
            typeof data.detalleTrabajo === "string" && data.detalleTrabajo.trim()
                ? data.detalleTrabajo.trim()
                : null;

        if (data.area === "SALIDA" && !detalleTrabajo) {
            return res.status(400).json({
                error: "Debe detallar el trabajo realizado o el motivo de salida.",
            });
        }

        const trabajoFinal = await prisma.$transaction(async (tx) => {
            // Si es SALIDA, cerrar únicamente la ENTRADA
            // perteneciente a esta misma orden/grupo.
            if (data.area === "SALIDA" && ordenGrupoIdFinal) {
                await tx.detalleTrabajoGestioo.updateMany({
                    where: {
                        ordenGrupoId: ordenGrupoIdFinal,
                        area: "ENTRADA",
                        estado: {
                            not: "COMPLETADA",
                        },
                    },
                    data: {
                        estado: "COMPLETADA",
                    },
                });
            }

            const nuevoTrabajo = await tx.detalleTrabajoGestioo.create({
                data: {
                    fecha: fechaTrabajo,
                    numeroOrden,
                    ordenGrupoId:
                        data.area === "SALIDA"
                            ? ordenGrupoIdFinal
                            : data.ordenGrupoId
                                ? Number(data.ordenGrupoId)
                                : null,
                    fechaIngreso:
                        data.area === "ENTRADA" || salidaDirecta
                            ? fechaTrabajo
                            : data.fechaIngreso
                                ? new Date(data.fechaIngreso)
                                : null,
                    tipoTrabajo: data.tipoTrabajo || "General",
                    descripcion: data.descripcion ?? null,
                    notas: data.notas ?? null,
                    detalleTrabajo,
                    area: data.area ?? "ENTRADA",
                    estado:
                        data.area === "SALIDA"
                            ? "COMPLETADA"
                            : data.estado ?? "PENDIENTE",
                    prioridad: data.prioridad ?? "NORMAL",
                    entidadId: data.entidadId ? Number(data.entidadId) : null,
                    productoId: data.productoId ? Number(data.productoId) : null,
                    servicioId: data.servicioId ? Number(data.servicioId) : null,
                    equipoId: equipoIdFinal,
                    tecnicoId: data.tecnicoId ? Number(data.tecnicoId) : null,
                    incluyeCargador: data.incluyeCargador ?? false,

                    destinoEquipo:
                        destinoEquipoSolicitado ?? DestinoEquipoTaller.SIN_DEFINIR,

                    destinoEquipoNota:
                        typeof data.destinoEquipoNota === "string" &&
                            data.destinoEquipoNota.trim()
                            ? data.destinoEquipoNota.trim()
                            : null,
                },
            });

            // Autoasignar ordenGrupoId para órdenes de ENTRADA y salidas directas (son su propio grupo)
            if (nuevoTrabajo.area === "ENTRADA" || salidaDirecta) {
                await tx.detalleTrabajoGestioo.update({
                    where: { id: nuevoTrabajo.id },
                    data: { ordenGrupoId: nuevoTrabajo.id },
                });
            }

            // Actualizar estado del equipo (VENDIDO si la salida es por venta)
            const estadoEquipoGuardar = estadoEquipoSegunDestino(
                data.area,
                destinoEquipoSolicitado,
                estadoEquipoFinal,
            );

            if (equipoIdFinal && estadoEquipoGuardar) {
                await tx.equipo.update({
                    where: { id_equipo: equipoIdFinal },
                    data: { estado: estadoEquipoGuardar },
                });
            }

            return tx.detalleTrabajoGestioo.findUnique({
                where: { id: nuevoTrabajo.id },
                include: {
                    entidad: true,
                    producto: true,
                    servicio: true,
                    equipo: { include: { solicitante: true } },
                    tecnico: {
                        select: { id_tecnico: true, nombre: true, email: true },
                    },
                },
            });
        });

        return res.status(201).json(trabajoFinal);

    } catch (error: any) {
        console.error(
            "❌ Error al crear detalle de trabajo:",
            error
        );

        if (
            error?.code === "P2002"
        ) {
            return res.status(409).json({
                error:
                    "Esta orden ya tiene una salida registrada.",
            });
        }

        return res.status(500).json({
            error:
                "Error al crear detalle de trabajo",
        });
    }
}

export async function getDetallesTrabajo(req: Request, res: Response) {
    try {
        const user = (req as any).user;
        const isCliente = user?.rol === "CLIENTE";

        if (isCliente && !user.empresaId) {
            return res.status(403).json({
                error: "Tu cuenta no tiene empresa asociada",
            });
        }

        const search =
            typeof req.query.search === "string"
                ? req.query.search.trim()
                : "";

        const where: any = {
            ...(isCliente
                ? {
                    entidad: {
                        empresaId: user.empresaId,
                    },
                }
                : {}),
            ...(search
                ? {
                    OR: [
                        {
                            numeroOrden: {
                                contains: search,
                                mode: "insensitive",
                            },
                        },
                        {
                            tipoTrabajo: {
                                contains: search,
                                mode: "insensitive",
                            },
                        },
                        {
                            descripcion: {
                                contains: search,
                                mode: "insensitive",
                            },
                        },
                        {
                            detalleTrabajo: {
                                contains: search,
                                mode: "insensitive",
                            },
                        },
                        {
                            entidad: {
                                nombre: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                        {
                            equipo: {
                                serial: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                        {
                            equipo: {
                                marca: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                        {
                            equipo: {
                                modelo: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                        {
                            tecnico: {
                                nombre: {
                                    contains: search,
                                    mode: "insensitive",
                                },
                            },
                        },
                    ],
                }
                : {}),
        };

        const detalles = await prisma.detalleTrabajoGestioo.findMany({
            where,
            orderBy: {
                fecha: "desc",
            },
            include: {
                entidad: true,
                equipo: {
                    include: {
                        solicitante: true,
                    },
                },
                tecnico: isCliente
                    ? false
                    : {
                        select: {
                            id_tecnico: true,
                            nombre: true,
                        },
                    },
                cotizacion: {
                    select: {
                        id: true,
                        estado: true,
                    },
                },
            },
        });

        return res.json(detalles);
    } catch (error) {
        console.error("❌ Error al obtener órdenes:", error);

        return res.status(500).json({
            error: "Error al obtener órdenes",
        });
    }
}

export async function getDetalleTrabajoById(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);
        const user = (req as any).user;

        const detalle = await prisma.detalleTrabajoGestioo.findUnique({
            where: { id },
            include: {
                entidad: true,
                producto: true,
                servicio: true,
                equipo: { include: { solicitante: true } },
                tecnico: true,
            },
        });

        if (!detalle) {
            return res.status(404).json({ error: "Detalle de trabajo no encontrado" });
        }

        // Verificar pertenencia para CLIENTE
        if (user?.rol === "CLIENTE") {
            if (!user.empresaId) {
                return res.status(403).json({ error: "Tu cuenta no tiene empresa asociada" });
            }
            // La entidad debe pertenecer a la empresa del cliente
            if (detalle.entidad?.empresaId !== user.empresaId) {
                return res.status(403).json({ error: "No autorizado" });
            }
        }

        return res.json(detalle);
    } catch (error) {
        console.error("❌ Error al obtener detalle:", error);
        return res.status(500).json({ error: "Error al obtener detalle de trabajo" });
    }
}

// Actualizar trabajo
export async function updateDetalleTrabajo(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);
        const data = req.body;

        const existing = await prisma.detalleTrabajoGestioo.findUnique({
            where: { id },
        });

        if (!existing) {
            return res.status(404).json({ error: "Detalle de trabajo no encontrado" });
        }

        /* =====================================================
   PROTEGER CAMBIO A SALIDA
===================================================== */

        if (
            data.area === "SALIDA" &&
            existing.area !== "SALIDA"
        ) {
            const ordenGrupoId =
                existing.ordenGrupoId ??
                existing.id;

            const salidaExistente =
                await prisma.detalleTrabajoGestioo.findFirst({
                    where: {
                        ordenGrupoId,

                        area:
                            "SALIDA",

                        id: {
                            not:
                                existing.id,
                        },
                    },

                    select: {
                        id: true,
                        numeroOrden: true,
                        fecha: true,
                    },
                });

            if (salidaExistente) {
                return res.status(409).json({
                    error:
                        `La orden #${ordenGrupoId} ya tiene una salida registrada.`,

                    salidaExistenteId:
                        salidaExistente.id,

                    numeroOrden:
                        salidaExistente.numeroOrden,
                });
            }
        }

        // Validar técnico si viene
        if (data.tecnicoId !== undefined && data.tecnicoId !== null) {
            const tecnico = await prisma.tecnico.findUnique({
                where: { id_tecnico: Number(data.tecnicoId) },
            });

            if (!tecnico) {
                return res.status(400).json({ error: "Técnico no válido" });
            }
        }

        const destinoEquipoSolicitado =
            data.destinoEquipo &&
                DESTINOS_EQUIPO_TALLER_VALIDOS.includes(data.destinoEquipo)
                ? data.destinoEquipo
                : null;

        if (data.destinoEquipo && !destinoEquipoSolicitado) {
            return res.status(400).json({
                error: "Destino de equipo no válido",
            });
        }

        const destinoEquipoFinal =
            data.destinoEquipo !== undefined
                ? destinoEquipoSolicitado
                : existing.destinoEquipo;

        if (
            data.area === "SALIDA" &&
            (
                !destinoEquipoFinal ||
                destinoEquipoFinal === DestinoEquipoTaller.SIN_DEFINIR
            )
        ) {
            return res.status(400).json({
                error:
                    "Debe confirmar el destino del equipo antes de registrar la salida.",
            });
        }

        /* Detalle del trabajo: si no viene en el body se conserva; en SALIDA es obligatorio */
        const detalleTrabajoFinal =
            data.detalleTrabajo !== undefined
                ? typeof data.detalleTrabajo === "string" && data.detalleTrabajo.trim()
                    ? data.detalleTrabajo.trim()
                    : null
                : existing.detalleTrabajo;

        if ((data.area ?? existing.area) === "SALIDA" && !detalleTrabajoFinal) {
            return res.status(400).json({
                error: "Debe detallar el trabajo realizado o el motivo de salida.",
            });
        }

        // Si se está cambiando a ENTRADA sin número de orden → generar número de orden
        const updateData: any = {
            tipoTrabajo: data.tipoTrabajo,
            descripcion: data.descripcion ?? null,
            estado:
                data.area === "SALIDA"
                    ? "COMPLETADA"
                    : data.estado ?? existing.estado,
            prioridad: data.prioridad,
            notas: data.notas ?? null,
            detalleTrabajo: detalleTrabajoFinal,
            area: data.area,
            fecha: data.fecha ? new Date(data.fecha) : existing.fecha,
            ordenGrupoId: existing.ordenGrupoId,
        };

        if (data.entidadId !== undefined) {
            updateData.entidadId = data.entidadId ? Number(data.entidadId) : null;
        }

        if (data.productoId !== undefined) {
            updateData.productoId = data.productoId ? Number(data.productoId) : null;
        }

        if (data.servicioId !== undefined) {
            updateData.servicioId = data.servicioId ? Number(data.servicioId) : null;
        }

        if (data.equipoId !== undefined) {
            updateData.equipoId = data.equipoId ? Number(data.equipoId) : null;
        }

        if (data.tecnicoId !== undefined) {
            updateData.tecnicoId = data.tecnicoId ? Number(data.tecnicoId) : null;
        }

        if (data.incluyeCargador !== undefined) {
            updateData.incluyeCargador = Boolean(data.incluyeCargador);
        }

        const equipoIdFinal =
            data.equipoId !== undefined
                ? data.equipoId
                    ? Number(data.equipoId)
                    : null
                : existing.equipoId;

        const estadoEquipoSolicitado =
            data.estadoEquipo && ESTADOS_EQUIPO_VALIDOS.includes(data.estadoEquipo)
                ? data.estadoEquipo
                : null;

        if (data.estadoEquipo && !estadoEquipoSolicitado) {
            return res.status(400).json({
                error: "Estado de equipo no válido",
            });
        }

        if (data.destinoEquipo !== undefined) {
            updateData.destinoEquipo =
                destinoEquipoSolicitado ?? DestinoEquipoTaller.SIN_DEFINIR;
        }

        if (data.destinoEquipoNota !== undefined) {
            updateData.destinoEquipoNota =
                typeof data.destinoEquipoNota === "string" &&
                    data.destinoEquipoNota.trim()
                    ? data.destinoEquipoNota.trim()
                    : null;
        }

        /* VENDIDO si la salida es por venta (ver estadoEquipoSegunDestino) */
        const estadoEquipoFinal = estadoEquipoSegunDestino(
            data.area,
            destinoEquipoFinal,
            (estadoEquipoSolicitado as EstadoEquipo | null) ??
            estadoEquipoPorArea(data.area),
        );

        const detalleActualizado = await prisma.$transaction(async (tx) => {
            if (
                data.area === "SALIDA" &&
                existing.area !== "SALIDA"
            ) {
                const ordenGrupoId =
                    existing.ordenGrupoId ??
                    existing.id;

                await tx.detalleTrabajoGestioo.updateMany({
                    where: {
                        ordenGrupoId,
                        area: "ENTRADA",
                        estado: {
                            not: "COMPLETADA",
                        },
                    },
                    data: {
                        estado: "COMPLETADA",
                    },
                });
            }

            const detalle = await tx.detalleTrabajoGestioo.update({
                where: { id },
                data: updateData,
                include: {
                    entidad: true,
                    producto: true,
                    servicio: true,
                    equipo: {
                        include: {
                            solicitante: true,
                        },
                    },
                    tecnico: true,
                },
            });

            if (equipoIdFinal && estadoEquipoFinal) {
                await tx.equipo.update({
                    where: {
                        id_equipo: equipoIdFinal,
                    },
                    data: {
                        estado: estadoEquipoFinal,
                    },
                });
            }

            return detalle;
        });

        return res.json(detalleActualizado);

    } catch (error: any) {
        console.error(
            "❌ Error al actualizar detalle:",
            error
        );

        if (
            error?.code === "P2002"
        ) {
            return res.status(409).json({
                error:
                    "Esta orden ya tiene una salida registrada.",
            });
        }

        return res.status(500).json({
            error:
                "Error al actualizar detalle de trabajo",
        });
    }
}

// Eliminar trabajo
export async function deleteDetalleTrabajo(req: Request, res: Response) {
    try {
        const id = Number(req.params.id);

        await prisma.detalleTrabajoGestioo.delete({
            where: { id },
        });

        return res.json({
            success: true,
            message: "Detalle de trabajo eliminado correctamente",
        });
    } catch (error) {
        console.error("❌ Error al eliminar detalle:", error);
        return res.status(500).json({ error: "Error al eliminar detalle de trabajo" });
    }
}

// Obtener trabajos por equipo
export async function getDetallesTrabajoByEquipo(req: Request, res: Response) {
    try {
        const equipoId = Number(req.params.equipoId);

        const trabajos = await prisma.detalleTrabajoGestioo.findMany({
            where: { equipoId },
            orderBy: { fecha: "desc" },
            include: {
                entidad: true,
                producto: true,
                servicio: true,
                equipo: true,
                tecnico: true,
            },
        });

        return res.json(trabajos);
    } catch (error) {
        console.error("❌ Error al obtener trabajos por equipo:", error);
        return res.status(500).json({ error: "Error al obtener trabajos por equipo" });
    }
}

// Obtener trabajos por técnico
export async function getDetallesTrabajoByTecnico(req: Request, res: Response) {
    try {
        const tecnicoId = Number(req.params.tecnicoId);

        const trabajos = await prisma.detalleTrabajoGestioo.findMany({
            where: { tecnicoId },
            orderBy: { fecha: "desc" },
            include: {
                entidad: true,
                producto: true,
                servicio: true,
                equipo: true,
            },
        });

        return res.json(trabajos);
    } catch (error) {
        console.error("❌ Error al obtener trabajos por técnico:", error);
        return res.status(500).json({ error: "Error al obtener trabajos por técnico" });
    }
}

// Generar cotización desde orden
export async function generarCotizacionDesdeOrden(req: Request, res: Response) {
    try {
        const numeroOrden = req.params.numeroOrden;

        if (!numeroOrden) {
            return res.status(400).json({ error: "numeroOrden es requerido" });
        }

        // 1️⃣ Traer todos los trabajos de la orden
        const trabajos = await prisma.detalleTrabajoGestioo.findMany({
            where: { numeroOrden },
        });

        if (trabajos.length === 0) {
            return res.status(404).json({ error: "Orden no encontrada" });
        }

        // 2️⃣ Filtrar trabajos que aún no estén vinculados a cotización
        const trabajosPendientes = trabajos.filter(t => !t.cotizacionId);

        if (trabajosPendientes.length === 0) {
            return res.status(400).json({
                error: "Todos los trabajos de esta orden ya están cotizados"
            });
        }

        const entidadId = trabajos[0]?.entidadId ?? null;

        // 3️⃣ Crear cotización
        const nuevaCotizacion = await prisma.cotizacionGestioo.create({
            data: {
                entidadId,
                estado: "BORRADOR",
                ordenGenerada: false,
                items: {
                    create: trabajosPendientes.map(t => ({
                        tipo: t.productoId
                            ? "PRODUCTO"
                            : t.servicioId
                                ? "SERVICIO"
                                : "ADICIONAL",

                        nombre: t.descripcion ?? "Trabajo técnico",
                        descripcion: t.descripcion ?? "",
                        cantidad: 1,
                        precio: 0,
                        precioOriginalCLP: 0,
                        tieneIVA: true,
                        tieneDescuento: false,
                        porcentaje: 0,
                        sku: null
                    }))
                }
            }
        });

        // 4️⃣ Vincular trabajos a la cotización creada
        await prisma.detalleTrabajoGestioo.updateMany({
            where: {
                numeroOrden,
                cotizacionId: null
            },
            data: {
                cotizacionId: nuevaCotizacion.id,
                origenTrabajo: "DESDE_COTIZACION"
            }
        });

        return res.json({
            message: "Cotización creada correctamente",
            cotizacionId: nuevaCotizacion.id
        });

    } catch (error) {
        console.error("❌ Error al generar cotización:", error);
        return res.status(500).json({ error: "Error al generar cotización" });
    }
}
