// src/lib/prisma.ts
import { PrismaClient } from "@prisma/client";
import { getCurrentUserId } from "../lib/request-context.js";
const CONNECTION_ERROR_CODES = new Set(["P1001", "P1002", "P1008", "P1017"]);
const globalForPrisma = globalThis;
export async function withRetry(fn, retries = 3, delayMs = 1500) {
    let lastErr;
    for (let i = 0; i < retries; i++) {
        try {
            return await fn();
        }
        catch (err) {
            const code = err?.code;
            if (code && CONNECTION_ERROR_CODES.has(code)) {
                lastErr = err;
                console.warn(`[prisma] connection error ${code}, retry ${i + 1}/${retries} in ${delayMs}ms`);
                await new Promise(r => setTimeout(r, delayMs));
            }
            else {
                throw err;
            }
        }
    }
    throw lastErr;
}
export const prismaBase = globalForPrisma.ridsPrismaBase ?? new PrismaClient({
//log:
//process.env.NODE_ENV === "development"
//  ? ["query", "error", "warn"]
//  : ["error"],
});
if (process.env.NODE_ENV !== "production") {
    globalForPrisma.ridsPrismaBase = prismaBase;
}
/* =========================
   EXTRAER ID DINÁMICAMENTE
========================= */
function extractId(obj) {
    if (!obj)
        return "unknown";
    for (const key of Object.keys(obj)) {
        if (key.toLowerCase().startsWith("id")) {
            return String(obj[key]);
        }
    }
    return "unknown";
}
/* =========================
   DIFF SEGURO
========================= */
function diffObjects(before, after) {
    const changes = {};
    if (!before || !after)
        return changes;
    const isPrimitive = (val) => val === null ||
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean";
    for (const key in after) {
        if (key === "updatedAt")
            continue; // opcional ignorar
        const beforeVal = before[key];
        const afterVal = after[key];
        // 🔥 Solo comparar primitivos
        if (!isPrimitive(afterVal))
            continue;
        if (beforeVal !== afterVal) {
            changes[key] = {
                before: beforeVal ?? null,
                after: afterVal ?? null,
            };
        }
    }
    return changes;
}
// --- Campos que nunca se guardan en claro en AuditLog (contrasena, password, claveTv, secretoRef…) ---
const CAMPO_SENSIBLE_AUDIT = /contrasena|password|clave|secret/i;
// --- Helper para sanitizar objetos antes de guardarlos en AuditLog (solo primitivos) ---
function sanitizeForAudit(obj) {
    if (!obj)
        return {};
    const clean = {};
    const isPrimitive = (val) => val === null ||
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean";
    for (const key in obj) {
        if (isPrimitive(obj[key])) {
            /* Contraseñas y secretos nunca se copian al historial */
            clean[key] =
                CAMPO_SENSIBLE_AUDIT.test(key) && obj[key]
                    ? "••••"
                    : obj[key];
        }
    }
    return clean;
}
// --- Helper reutilizable ---
async function getNombreSolicitante(id) {
    if (!id)
        return null;
    const sol = await prismaBase.solicitante.findUnique({
        where: { id_solicitante: Number(id) },
        select: { nombre: true }
    });
    return sol?.nombre || null;
}
function formatAdicionalesForAudit(adicionales) {
    if (!Array.isArray(adicionales) ||
        adicionales.length === 0) {
        return null;
    }
    return adicionales
        .map((a) => {
        const tipo = a?.tipo ??
            "OTRO";
        const cantidad = Number(a?.cantidad) > 0
            ? Number(a.cantidad)
            : 1;
        const nombre = String(a?.nombre ?? "").trim();
        const descripcion = String(a?.descripcion ?? "").trim();
        const marcaModelo = [
            a?.marca,
            a?.modelo,
        ]
            .map((value) => String(value ?? "").trim())
            .filter(Boolean)
            .join(" ");
        const serial = String(a?.serialAdicional ??
            "").trim();
        const partes = [
            tipo,
            nombre ||
                descripcion ||
                null,
            marcaModelo ||
                null,
            serial
                ? `Serial: ${serial}`
                : null,
            cantidad > 1
                ? `x${cantidad}`
                : null,
        ]
            .filter(Boolean);
        return partes.join(" - ");
    })
        .join(" | ");
}
function flattenAdicionalesRelacionForAudit(relaciones) {
    if (!Array.isArray(relaciones)) {
        return [];
    }
    return relaciones
        .map((relacion) => relacion?.adicional)
        .filter(Boolean);
}
/* =========================
   EXTENSION GLOBAL AUTOMÁTICA
========================= */
/* Modelos que NO se auditan: su historial ya vive en sus propias tablas
   (TicketMessage/TicketEvent, EquipoAgenteEvento, AgendaVisita…) y copiarlos
   a AuditLog solo ocupaba espacio. Decisión 17-12-2026. */
const MODELOS_SIN_AUDITORIA = new Set([
    "TicketMessage",
    "TicketAttachment",
    "TicketEvent",
    "TicketSlaAlertLog",
    "ProcessedInboundEmail",
    "EquipoAgenteEvento",
    "AgendaTecnico",
    "AgendaVisita",
    "RefreshToken",
]);
export const prisma = prismaBase.$extends({
    query: {
        $allModels: {
            async create({ model, args, query }) {
                const actorId = getCurrentUserId();
                const result = await query(args);
                if (!model || model === "AuditLog" || MODELOS_SIN_AUDITORIA.has(model))
                    return result;
                const r = result;
                let auditChanges;
                let description = null;
                if (model === "Equipo") {
                    /*
                      CREATE de Equipo queda con el mismo formato que UPDATE:
                      cada campo contiene before y after.
                    */
                    auditChanges = {
                        id_equipo: {
                            before: null,
                            after: r.id_equipo,
                        },
                        serial: {
                            before: null,
                            after: r.serial ?? null,
                        },
                        marca: {
                            before: null,
                            after: r.marca ?? null,
                        },
                        modelo: {
                            before: null,
                            after: r.modelo ?? null,
                        },
                        tipo: {
                            before: null,
                            after: r.tipo ?? null,
                        },
                        estado: {
                            before: null,
                            after: r.estado ?? null,
                        },
                        propiedad: {
                            before: null,
                            after: r.propiedad ?? null,
                        },
                        propietarioExterno: {
                            before: null,
                            after: r.propietarioExterno ?? null,
                        },
                        idSolicitante: {
                            before: null,
                            after: r.idSolicitante ?? null,
                        },
                        empresaId: {
                            before: null,
                            after: r.empresaId ?? null,
                        },
                    };
                    description = [
                        "Equipo creado:",
                        r.marca ?? "",
                        r.modelo ?? "",
                        r.serial ? `(${r.serial})` : "",
                    ]
                        .filter(Boolean)
                        .join(" ");
                }
                else {
                    auditChanges = sanitizeForAudit(r);
                }
                // 2. ENRIQUECIMIENTO: Si es Historial, buscamos el nombre del solicitante
                // Esto inyecta el nombre en el log sin tocar el frontend
                if (model === "Historial" && r.solicitanteId) {
                    const nombre = await getNombreSolicitante(r.solicitanteId);
                    if (nombre)
                        auditChanges.nombreSolicitante = nombre;
                }
                // NUEVA LÓGICA: Si estás creando un Solicitante, captura su nombre directamente
                if (model?.toLowerCase() === "solicitante" && r.nombre) {
                    auditChanges.nombreSolicitante = r.nombre;
                }
                // 3. Lógica original para obtener empresaId
                let empresaId = null;
                if (model === "Equipo") {
                    const equipoFull = await prismaBase.equipo.findUnique({
                        where: {
                            id_equipo: r.id_equipo,
                        },
                        include: {
                            solicitante: true,
                        },
                    });
                    empresaId =
                        equipoFull?.empresaId ??
                            equipoFull?.solicitante?.empresaId ??
                            null;
                }
                else if (model?.toLowerCase() === "solicitante") {
                    empresaId = r.empresaId ?? null;
                }
                else if (model === "Empresa") {
                    empresaId = r.id_empresa ?? null;
                }
                if (model === "DetalleEquipo") {
                    const equipo = await prismaBase.equipo.findUnique({
                        where: {
                            id_equipo: r.idEquipo,
                        },
                        include: {
                            solicitante: true,
                        },
                    });
                    empresaId =
                        equipo?.empresaId ??
                            equipo?.solicitante?.empresaId ??
                            null;
                }
                // 4. Guardamos el log con los cambios ya enriquecidos
                await prismaBase.auditLog.create({
                    data: {
                        entity: model,
                        entityId: extractId(r),
                        empresaId,
                        action: "CREATE",
                        changes: auditChanges,
                        actorId,
                        description,
                    },
                });
                return result;
            },
            // --- Lógica similar para UPDATE, con enriquecimiento previo ---
            async update({ model, args, query }) {
                const actorId = getCurrentUserId();
                if (!model || model === "AuditLog" || MODELOS_SIN_AUDITORIA.has(model)) {
                    return query(args);
                }
                const delegate = prismaBase[model.charAt(0).toLowerCase() + model.slice(1)];
                let before = null;
                if (args?.where) {
                    if (model === "Equipo") {
                        before =
                            await prismaBase.equipo.findUnique({
                                where: args.where,
                                include: {
                                    detalle: true,
                                    adicionalesRelacion: {
                                        include: {
                                            adicional: true,
                                        },
                                    },
                                },
                            });
                    }
                    else if (model === "DetalleEquipo") {
                        before = await prismaBase.detalleEquipo.findUnique({
                            where: args.where,
                        });
                    }
                    else {
                        before = await delegate.findUnique({
                            where: args.where,
                        });
                    }
                }
                const result = await query(args);
                const r = result;
                let afterSource = r;
                if (model === "Equipo") {
                    afterSource =
                        await prismaBase.equipo.findUnique({
                            where: {
                                id_equipo: r.id_equipo,
                            },
                            include: {
                                detalle: true,
                                adicionalesRelacion: {
                                    include: {
                                        adicional: true,
                                    },
                                },
                            },
                        });
                }
                const after = model === "Equipo"
                    ? sanitizeForAudit({
                        ...afterSource,
                        ...(afterSource?.detalle ?? {}),
                        adicionalesResumen: formatAdicionalesForAudit(flattenAdicionalesRelacionForAudit(afterSource
                            ?.adicionalesRelacion)),
                    })
                    : sanitizeForAudit(r);
                const beforeClean = model === "Equipo"
                    ? sanitizeForAudit({
                        ...before,
                        ...(before?.detalle ?? {}),
                        adicionalesResumen: formatAdicionalesForAudit(flattenAdicionalesRelacionForAudit(before
                            ?.adicionalesRelacion)),
                    })
                    : sanitizeForAudit(before);
                const changes = diffObjects(beforeClean, after);
                if (model === "Equipo") {
                    const oldId = before?.idSolicitante;
                    const newId = afterSource?.idSolicitante;
                    if (oldId !== newId) {
                        const [oldName, newName] = await Promise.all([
                            getNombreSolicitante(oldId),
                            getNombreSolicitante(newId),
                        ]);
                        // Reemplaza el cambio de ID por nombres legibles
                        delete changes.idSolicitante;
                        changes["Id Solicitante"] = { before: oldName ?? oldId ?? null, after: newName ?? newId ?? null };
                    }
                }
                if (Object.keys(changes).length === 0) {
                    return result;
                }
                if (model === "Historial") {
                    const oldId = before?.solicitanteId;
                    const newId = r?.solicitanteId;
                    // Solo procesamos si hay IDs involucrados
                    if (oldId || newId) {
                        const oldName = await getNombreSolicitante(oldId);
                        const newName = await getNombreSolicitante(newId);
                        // Solo agregamos al log si el nombre cambió o si se está creando/vinculando por primera vez
                        if (oldName !== newName) {
                            changes.nombreSolicitante = {
                                before: oldName,
                                after: newName,
                            };
                        }
                    }
                }
                let empresaId = null;
                if (model === "Equipo") {
                    empresaId =
                        afterSource?.empresaId ??
                            before?.empresaId ??
                            null;
                    if (!empresaId) {
                        const solicitanteIdFinal = afterSource?.idSolicitante ??
                            before?.idSolicitante ??
                            null;
                        if (solicitanteIdFinal) {
                            const solicitante = await prismaBase.solicitante.findUnique({
                                where: {
                                    id_solicitante: solicitanteIdFinal,
                                },
                                select: {
                                    empresaId: true,
                                },
                            });
                            empresaId =
                                solicitante?.empresaId ??
                                    null;
                        }
                    }
                }
                if (model?.toLowerCase() === "solicitante") {
                    empresaId = before?.empresaId ?? null;
                }
                if (model === "Empresa") {
                    empresaId = before?.id_empresa ?? null;
                }
                if (model === "DetalleEquipo") {
                    const equipo = await prismaBase.equipo.findUnique({
                        where: {
                            id_equipo: before?.idEquipo,
                        },
                        include: {
                            solicitante: true,
                        },
                    });
                    empresaId =
                        equipo?.empresaId ??
                            equipo?.solicitante?.empresaId ??
                            null;
                }
                await prismaBase.auditLog.create({
                    data: {
                        entity: model,
                        entityId: extractId(r),
                        empresaId,
                        action: "UPDATE",
                        changes: JSON.parse(JSON.stringify(changes)),
                        actorId,
                    },
                });
                return result;
            },
            // --- NUEVO MÉTODO PARA DELETE, con lógica similar pero adaptada ---
            async delete({ model, args, query }) {
                const actorId = getCurrentUserId();
                if (!model || model === "AuditLog" || MODELOS_SIN_AUDITORIA.has(model)) {
                    return query(args);
                }
                if (model?.toLowerCase() === "solicitante") {
                    const before = await prismaBase.solicitante.findUnique({
                        where: args.where,
                    });
                    const result = await prismaBase.solicitante.update({
                        where: args.where,
                        data: { isActive: false },
                    });
                    await prismaBase.auditLog.create({
                        data: {
                            entity: model,
                            entityId: before ? extractId(before) : "unknown",
                            empresaId: before?.empresaId ?? null,
                            action: "DELETE",
                            changes: sanitizeForAudit(before),
                            actorId,
                        },
                    });
                    return result;
                }
                const delegate = prismaBase[model.charAt(0).toLowerCase() + model.slice(1)];
                let before = null;
                if (args?.where) {
                    before = await delegate.findUnique({
                        where: args.where,
                    });
                }
                const result = await query(args);
                // --- ESTO ES LO QUE CAMBIA: Enriquecimiento para el DELETE ---
                let auditChanges = sanitizeForAudit(before);
                if (model === "Historial" && before?.solicitanteId) {
                    const nombre = await getNombreSolicitante(before.solicitanteId);
                    if (nombre)
                        auditChanges.nombreSolicitante = nombre;
                }
                // -------------------------------------------------------------
                let empresaId = null;
                if (model === "Equipo" && before?.idSolicitante) {
                    const solicitante = await prismaBase.solicitante.findUnique({
                        where: { id_solicitante: before.idSolicitante },
                    });
                    empresaId = solicitante?.empresaId ?? null;
                }
                else if (model?.toLowerCase() === "solicitante") {
                    empresaId = before?.empresaId ?? null;
                }
                else if (model === "Empresa") {
                    empresaId = before?.id_empresa ?? null;
                }
                if (model === "DetalleEquipo") {
                    const equipo = await prismaBase.equipo.findUnique({
                        where: { id_equipo: before?.idEquipo }, // ← before sí existe
                        include: { solicitante: true },
                    });
                    empresaId = equipo?.solicitante?.empresaId ?? null;
                }
                // Guardamos el log con los cambios ya enriquecidos
                await prismaBase.auditLog.create({
                    data: {
                        entity: model,
                        entityId: before ? extractId(before) : "unknown",
                        empresaId,
                        action: "DELETE",
                        // --- USAMOS LA VARIABLE ENRIQUECIDA ---
                        changes: auditChanges,
                        // -------------------------------------
                        actorId,
                    },
                });
                return result;
            },
        },
    },
});
//# sourceMappingURL=prisma.js.map