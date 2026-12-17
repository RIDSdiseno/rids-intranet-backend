// src/controllers/helpdesk/tickets.controller.ts
import type { Request, Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { TicketStatus, TicketPriority, TicketEventType, TicketActorType, MessageDirection } from "@prisma/client";
import { Prisma } from "@prisma/client";

import { graphReaderService } from '../../service/email/graph-reader.service.js';
import { buildTicketSla } from "./tickets-sla/ticketera-sla.controller.js";

import { ticketEmailTemplateService } from "../../service/email/reply-templates/ticket-email-template.service.js";

import { sendTicketAssignedEmail } from "./ticket-assignment-mailer.js";

import crypto from "crypto";

import { bus } from "../../lib/events.js";

import { getSlaConfigFromDB } from "../../config/sla.config.js";

import { uploadTicketAttachmentBuffer } from "../../config/ticket-attachments-storage.js";
import { sendTicketPendingEmail } from "./tickets-sla/ticket-sla-alert-mailer.js";

import { sincronizarRecordatorioTicket, cancelarRecordatoriosTicket } from "../../service/recordatorios.service.js";


import {
    supabaseAdmin,
    TICKET_ATTACHMENTS_BUCKET,
} from "../../lib/supabase/supabase.js";

// Extiende Request para tener req.user.id
declare global {
    namespace Express {
        interface Request {
            user?: { id: number };
        }
    }
}

// Agrega esta función helper junto a escapeHtml
function toHtmlEntities(str: string): string {
    return str
        .replace(/á/g, "&aacute;")
        .replace(/é/g, "&eacute;")
        .replace(/í/g, "&iacute;")
        .replace(/ó/g, "&oacute;")
        .replace(/ú/g, "&uacute;")
        .replace(/Á/g, "&Aacute;")
        .replace(/É/g, "&Eacute;")
        .replace(/Í/g, "&Iacute;")
        .replace(/Ó/g, "&Oacute;")
        .replace(/Ú/g, "&Uacute;")
        .replace(/ñ/g, "&ntilde;")
        .replace(/Ñ/g, "&Ntilde;")
        .replace(/ü/g, "&uuml;")
        .replace(/ü/g, "&uuml;");
}

function normalizeEmail(email?: string | null): string | null {
    if (!email) return null;
    const cleaned = email.trim().toLowerCase();
    return cleaned || null;
}

function normalizarAreaTecnico(area?: string | null): string {
    if (!area?.trim()) {
        return "Soporte Técnico";
    }

    const areaNormalizada = area
        .trim()
        .toUpperCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\s_-]+/g, " ");

    const labels: Record<string, string> = {
        "SOPORTE TECNICO": "Soporte Técnico",
        "INFORMATICA": "Informática",
        "SOPORTE TECNICO E INFORMATICA":
            "Soporte Técnico e Informática",
        "VENTAS": "Ventas",
        "ADMINISTRACION": "Administración",
    };

    return labels[areaNormalizada] ?? area.trim();
}

function splitEmails(value?: string | null): string[] {
    if (!value) return [];
    return value
        .split(",")
        .map((e) => normalizeEmail(e))
        .filter((e): e is string => Boolean(e));
}

function uniqueEmails(emails: Array<string | null | undefined>) {
    return [...new Set(emails.map(normalizeEmail).filter(Boolean) as string[])];
}

// Construye destinatarios "To" y "CC" para la respuesta, basándose en los mensajes anteriores del ticket
function buildReplyRecipients(
    messages: Array<{
        direction: MessageDirection | string;
        fromEmail?: string | null;
        toEmail?: string | null;
        cc?: string | null;
    }>,
    supportEmail: string,
    fallbackTo?: string | null
) {
    const support = normalizeEmail(supportEmail);
    const participants = new Set<string>();

    for (const msg of messages) {
        const from = normalizeEmail(msg.fromEmail);
        const to = splitEmails(msg.toEmail);
        const cc = splitEmails(msg.cc);

        if (from && from !== support) participants.add(from);

        for (const email of to) {
            if (email !== support) participants.add(email);
        }

        for (const email of cc) {
            if (email !== support) participants.add(email);
        }
    }

    const lastInbound = [...messages]
        .reverse()
        .find(
            (m) =>
                m.direction === MessageDirection.INBOUND &&
                normalizeEmail(m.fromEmail) !== support
        );

    const primaryTo =
        normalizeEmail(lastInbound?.fromEmail) ||
        normalizeEmail(fallbackTo) ||
        [...participants][0] ||
        null;

    if (!primaryTo) {
        return { to: [], cc: [] };
    }

    participants.delete(primaryTo);

    return {
        to: [primaryTo],
        cc: [...participants],
    };
}

const HELPDESK_ASSIGN_ALLOWED_ROLES = [
    "ADMIN",
    "ADMINISTRACION",
] as const;

async function canAssignTickets(agentId?: number | null): Promise<boolean> {
    if (!agentId) return false;

    const tecnico = await prisma.tecnico.findUnique({
        where: { id_tecnico: agentId },
        select: {
            status: true,
            rol: true,
        },
    });

    if (!tecnico?.status) return false;

    const rol = String(tecnico.rol ?? "").toUpperCase().trim();

    return HELPDESK_ASSIGN_ALLOWED_ROLES.includes(
        rol as typeof HELPDESK_ASSIGN_ALLOWED_ROLES[number]
    );
}

// Crear ticket
export async function createTicket(req: Request, res: Response) {
    try {
        const {
            empresaId,
            requesterId,
            subject,
            message,
            priority,
            assigneeId,
            fromEmail: bodyFromEmail,
        } = req.body;

        const files = req.files as Express.Multer.File[] | undefined;

        function toPositiveInt(value: unknown): number | null {
            if (value === undefined || value === null || value === "") return null;

            const num = Number(value);

            return Number.isInteger(num) && num > 0 ? num : null;
        }

        let empresaIdFinal = toPositiveInt(empresaId);
        const requesterIdFinal = toPositiveInt(requesterId);
        const assigneeIdFinal = toPositiveInt(assigneeId);

        // Si no se envió empresaId pero sí un correo manual, asignamos a "SIN CLASIFICAR" para no bloquear la creación del ticket (el agente luego puede editar el ticket y asignar la empresa correcta).
        if (!empresaIdFinal && bodyFromEmail?.trim()) {
            const empresaSinClasificar = await prisma.empresa.findFirst({
                where: {
                    nombre: {
                        equals: "SIN CLASIFICAR",
                        mode: "insensitive",
                    },
                },
                select: { id_empresa: true },
            });

            // Si no existe la empresa "SIN CLASIFICAR", respondemos con error para que el equipo de soporte cree esa empresa primero, ya que es necesaria para este flujo de fallback.
            if (!empresaSinClasificar) {
                return res.status(400).json({
                    ok: false,
                    message: "No existe la empresa SIN CLASIFICAR",
                });
            }

            empresaIdFinal = empresaSinClasificar.id_empresa;
        }

        // Validaciones básicas
        if (!requesterIdFinal && !bodyFromEmail?.trim()) {
            return res.status(400).json({
                ok: false,
                message: "Debes seleccionar un contacto o ingresar un correo manual",
            });
        }

        const publicId = crypto.randomUUID();

        if (!empresaIdFinal) {
            return res.status(400).json({
                ok: false,
                message: "Debes seleccionar una empresa válida.",
            });
        }

        if (!subject?.trim()) {
            return res.status(400).json({
                ok: false,
                message: "El asunto del ticket es obligatorio.",
            });
        }

        if (bodyFromEmail?.trim()) {
            const cleanEmail = bodyFromEmail.trim().toLowerCase();

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
                return res.status(400).json({
                    ok: false,
                    message: "El correo manual no tiene un formato válido.",
                });
            }
        }

        if (files?.length && files.length > 10) {
            return res.status(400).json({
                ok: false,
                message: "Solo puedes adjuntar hasta 10 archivos.",
            });
        }

        // Creamos el ticket dentro de una transacción para asegurar que la creación del ticket, 
        // el evento de creación y el mensaje inicial (si existe) se creen de forma atómica. 
        // Luego emitimos un evento "ticket.created" para que otros sistemas puedan reaccionar a
        //  la creación del ticket (como enviar notificaciones, actualizar dashboards, etc). 
        // Finalmente, si el ticket tiene un correo de origen válido, intentamos enviar 
        // un auto-reply al cliente con un template personalizado.
        let createdInitialMessageId: number | null = null;

        const ticket = await prisma.$transaction(async (tx) => {
            const ticket = await tx.ticket.create({
                data: {
                    publicId,
                    subject,
                    status: TicketStatus.OPEN,
                    priority: priority ?? TicketPriority.NORMAL,
                    channel: "WEB",
                    lastActivityAt: new Date(),
                    fromEmail: bodyFromEmail?.trim() || null,

                    empresa: {
                        connect: { id_empresa: empresaIdFinal },
                    },

                    ...(requesterIdFinal && {
                        requester: {
                            connect: { id_solicitante: requesterIdFinal },
                        },
                    }),

                    ...(assigneeIdFinal && {
                        assignee: {
                            connect: { id_tecnico: assigneeIdFinal },
                        },
                    }),
                },
            });

            await tx.ticketEvent.create({
                data: {
                    ticketId: ticket.id,
                    type: TicketEventType.CREATED,
                    actorType: TicketActorType.SYSTEM,
                },
            });

            if (assigneeIdFinal) {
                await tx.ticketEvent.create({
                    data: {
                        ticketId: ticket.id,
                        type: TicketEventType.ASSIGNED,
                        oldValue: null,
                        newValue: String(assigneeIdFinal),
                        actorType: req.user?.id
                            ? TicketActorType.AGENT
                            : TicketActorType.SYSTEM,
                        actorId: req.user?.id ?? null,
                    },
                });
            }

            const hasMessage = Boolean(message?.trim());
            const hasFiles = Boolean(files?.length);

            if (hasMessage || hasFiles) {
                const createdMessage = await tx.ticketMessage.create({
                    data: {
                        ticketId: ticket.id,
                        direction: MessageDirection.OUTBOUND,
                        bodyText: message?.trim() || "",
                        isInternal: false,
                        fromEmail: process.env.EMAIL_USER ?? null,
                        toEmail: bodyFromEmail?.trim() || null,
                    },
                });

                createdInitialMessageId =
                    createdMessage.id;

                await tx.ticketEvent.create({
                    data: {
                        ticketId: ticket.id,
                        type: TicketEventType.MESSAGE_SENT,
                        actorType: TicketActorType.AGENT,
                        actorId: req.user?.id ?? null,
                    },
                });
            }

            return ticket;
        },
            {
                maxWait: 10000,
                timeout: 15000,
            }
        );

        /* =========================================================
   GUARDAR ADJUNTOS FUERA DE LA TRANSACCIÓN
========================================================= */
        if (
            files?.length &&
            createdInitialMessageId
        ) {
            for (
                const file
                of files
            ) {
                if (
                    !file.buffer
                ) {
                    throw new Error(
                        `Adjunto sin buffer: ${file.originalname}`
                    );
                }

                const uploaded =
                    await uploadTicketAttachmentBuffer({
                        ticketId:
                            ticket.id,

                        messageId:
                            createdInitialMessageId,

                        buffer:
                            file.buffer,

                        filename:
                            file.originalname,

                        mimeType:
                            file.mimetype ||
                            "application/octet-stream",
                    });

                await prisma
                    .ticketAttachment
                    .create({
                        data: {
                            messageId:
                                createdInitialMessageId,

                            filename:
                                uploaded.filename,

                            mimeType:
                                uploaded.mimeType,

                            url:
                                uploaded.url,

                            bytes:
                                uploaded.bytes,

                            isInline:
                                false,

                            contentId:
                                null,
                        },
                    });
            }
        }

        // Emitimos evento de ticket creado para que otros sistemas puedan reaccionar (notificaciones, dashboards, etc)
        bus.emit("ticket.created", {
            id: ticket.id,
            publicId: ticket.publicId,
            subject: ticket.subject,
            empresaId: ticket.empresaId,
            priority: ticket.priority,
            channel: ticket.channel,
        });

        // 🆕 Auto-reply si el ticket tiene email de origen
        const fromEmail =
            bodyFromEmail ||           // 1️⃣ email ingresado manualmente por el agente
            ticket.fromEmail ||        // 2️⃣ email de origen si vino de email entrante
            (requesterIdFinal
                ? (await prisma.solicitante.findUnique({
                    where: { id_solicitante: requesterIdFinal },
                    select: { email: true },
                }))?.email
                : null);

        const normalizedFromEmail = fromEmail?.trim().toLowerCase() || null;

        if (
            normalizedFromEmail &&
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedFromEmail)
        ) {
            return res.status(400).json({
                ok: false,
                message: "El correo manual no tiene un formato válido",
            });
        }

        const emailAttachments = files?.length
            ? files.map((file) => ({
                name: file.originalname,
                contentType: file.mimetype || "application/octet-stream",
                contentBytes: file.buffer.toString("base64"),
            }))
            : [];

        const tecnico = ticket.assigneeId
            ? await prisma.tecnico.findUnique({
                where: { id_tecnico: ticket.assigneeId },
                select: {
                    nombre: true,
                    email: true,
                    cargo: true,
                    area: true,
                    firma: {
                        select: { path: true },
                    },
                },
            })
            : null;

        if (
            normalizedFromEmail &&
            normalizedFromEmail !== process.env.EMAIL_USER?.trim().toLowerCase()
        ) {
            try {
                const areaTecnicoNormalizada = normalizarAreaTecnico(
                    tecnico?.area
                );

                const tecnicoRender = tecnico
                    ? {
                        nombre: tecnico.nombre,
                        email: tecnico.email,
                        cargo: tecnico.cargo,
                        area: areaTecnicoNormalizada,
                        firmaPath: tecnico.firma?.path ?? null,
                    }
                    : null;

                const rendered = await ticketEmailTemplateService.render({
                    key: "TICKET_CREATED_WEB",
                    tecnico: tecnicoRender,
                    vars: {
                        nombre: "Cliente",
                        ticketId: ticket.id,
                        subject: ticket.subject,
                        bodyOriginal: "",
                        messageHtml: ticketEmailTemplateService.textToHtml(
                            message?.trim() || "Sin detalle adicional."
                        ),
                        nombreTecnico:
                            tecnico?.nombre || "Equipo de Soporte Técnico",
                        emailTecnico:
                            tecnico?.email || "soporte@rids.cl",
                        cargoTecnico:
                            tecnico?.cargo || "Soporte Técnico",
                        areaTecnico:
                            areaTecnicoNormalizada,
                    },
                });

                if (rendered.isEnabled) {
                    await graphReaderService.sendReplyEmail({
                        to: normalizedFromEmail,
                        subject: rendered.subject,
                        bodyHtml: rendered.bodyHtml,
                        attachments: emailAttachments,
                    });
                }
            } catch (err) {
                console.error("⚠️ Error enviando auto-reply:", err);
            }
        }

        return res.status(201).json({
            ok: true,
            ticketId: ticket.id,
        });
    } catch (error: any) {
        console.error("❌ Error al crear ticket:", error);

        return res.status(500).json({
            ok: false,
            message: "No se pudo crear el ticket",
            detail:
                process.env.NODE_ENV === "production"
                    ? undefined
                    : error?.message || "Error interno del servidor",
        });
    }
}

// Responder ticket como agente
export async function replyTicketAsAgent(req: Request, res: Response) {
    try {
        const ticketId = Number(req.params.id);
        const { message } = req.body;
        const isInternal = req.body.isInternal === "true";

        let to: string[] = [];
        let cc: string[] = [];

        try {
            to = JSON.parse(req.body.to || "[]");
            cc = JSON.parse(req.body.cc || "[]");
        } catch {
            return res.status(400).json({
                ok: false,
                message: "Los destinatarios del correo no tienen un formato válido.",
            });
        }

        const agentId = req.user?.id;
        const files = req.files as Express.Multer.File[] | undefined;

        if (!Number.isInteger(ticketId) || ticketId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de ticket inválido.",
            });
        }

        if (!message?.trim()) {
            return res.status(400).json({
                ok: false,
                message: "Debes escribir un mensaje antes de responder.",
            });
        }

        if (files?.length && files.length > 10) {
            return res.status(400).json({
                ok: false,
                message: "Solo puedes adjuntar hasta 10 archivos.",
            });
        }

        if (!ticketId) {
            return res.status(400).json({
                ok: false,
                message: "Ticket inválido",
            });
        }

        // Primero actualizamos la base de datos (creación del mensaje, actualización del ticket, creación del evento
        const ticket = await prisma.ticket.findUnique({
            where: { id: ticketId },
            include: {
                requester: true,
                assignee: {
                    select: {
                        id_tecnico: true,
                        nombre: true,
                        email: true,
                        cargo: true,
                        area: true,
                        firma: {
                            select: { path: true }
                        }
                    }
                },
                messages: {
                    orderBy: { createdAt: "asc" },
                    select: {
                        direction: true,
                        fromEmail: true,
                        toEmail: true,
                        cc: true,
                        sourceMessageId: true,
                    },
                },
            },
        });

        if (!ticket) {
            return res.status(404).json({ ok: false, message: "Ticket no encontrado" });
        }
        const supportEmail = (process.env.EMAIL_USER || "").trim().toLowerCase();

        const replyRecipients = buildReplyRecipients(
            ticket.messages.map((m) => ({
                direction: m.direction,
                fromEmail: m.fromEmail,
                toEmail: m.toEmail,
                cc: m.cc,
            })),
            supportEmail,
            ticket.requester?.email ?? ticket.fromEmail ?? null
        );

        const toEmails = uniqueEmails(
            to.length ? to : replyRecipients.to
        );

        const ccEmails = uniqueEmails(
            cc.length ? cc : replyRecipients.cc
        ).filter(email => !toEmails.includes(email));

        // Actualizamos la base de datos dentro de una transacción para asegurar que la creación 
        // del mensaje, la actualización del ticket y la creación del evento se realicen de 
        // forma atómica. Luego, si el mensaje no es interno, intentamos enviar un correo al cliente con un template personalizado usando el graphReaderService.
        let createdMessageId: number | null =
            null;

        let replyToSourceMessageId:
            string | null =
            null;

        await prisma.$transaction(
            async (tx) => {
                const fromEmail =
                    process.env.EMAIL_USER ??
                    null;

                const lastInboundMessage =
                    [...ticket.messages]
                        .reverse()
                        .find(
                            (m) =>
                                m.direction ===
                                MessageDirection.INBOUND &&
                                m.sourceMessageId
                        );

                replyToSourceMessageId =
                    lastInboundMessage
                        ?.sourceMessageId ??
                    null;

                const createdMessage =
                    await tx.ticketMessage.create({
                        data: {
                            ticketId,

                            direction:
                                MessageDirection.OUTBOUND,

                            bodyText:
                                message,

                            isInternal:
                                Boolean(
                                    isInternal
                                ),

                            fromEmail,

                            toEmail:
                                toEmails.join(
                                    ","
                                ),

                            cc:
                                ccEmails.length
                                    ? ccEmails.join(
                                        ","
                                    )
                                    : null,

                            sourceInReplyTo:
                                replyToSourceMessageId,
                        },
                    });

                createdMessageId =
                    createdMessage.id;

                const now =
                    new Date();

                const updateData:
                    any = {
                    lastActivityAt:
                        now,
                };

                const shouldAutoOpenTicket =
                    ticket.status ===
                    TicketStatus.NEW ||
                    ticket.status ===
                    TicketStatus.PENDING;

                if (
                    shouldAutoOpenTicket
                ) {
                    updateData.status =
                        TicketStatus.OPEN;
                }

                if (
                    !ticket.firstResponseAt &&
                    !isInternal &&
                    agentId &&
                    ticket.assigneeId
                ) {
                    updateData.firstResponseAt =
                        now;
                }

                await tx.ticket.update({
                    where: {
                        id:
                            ticketId,
                    },

                    data:
                        updateData,
                });

                await tx.ticketEvent.create({
                    data: {
                        ticketId,

                        type:
                            TicketEventType.MESSAGE_SENT,

                        actorType:
                            TicketActorType.AGENT,

                        actorId:
                            agentId ??
                            null,
                    },
                });

                if (
                    shouldAutoOpenTicket
                ) {
                    await tx.ticketEvent.create({
                        data: {
                            ticketId,

                            type:
                                TicketEventType.STATUS_CHANGED,

                            oldValue:
                                ticket.status,

                            newValue:
                                TicketStatus.OPEN,

                            actorType:
                                agentId
                                    ? TicketActorType.AGENT
                                    : TicketActorType.SYSTEM,

                            actorId:
                                agentId ??
                                null,
                        },
                    });
                }
            }
        );

        /* =========================================================
   GUARDAR ADJUNTOS FUERA DE LA TRANSACCIÓN
========================================================= */

        if (
            files?.length &&
            createdMessageId
        ) {
            for (
                const file
                of files
            ) {
                if (
                    !file.buffer
                ) {
                    throw new Error(
                        `Adjunto sin buffer: ${file.originalname}`
                    );
                }

                const uploaded =
                    await uploadTicketAttachmentBuffer({
                        ticketId,

                        messageId:
                            createdMessageId,

                        buffer:
                            file.buffer,

                        filename:
                            file.originalname,

                        mimeType:
                            file.mimetype ||
                            "application/octet-stream",
                    });

                await prisma
                    .ticketAttachment
                    .create({
                        data: {
                            messageId:
                                createdMessageId,

                            filename:
                                uploaded.filename,

                            mimeType:
                                uploaded.mimeType,

                            url:
                                uploaded.url,

                            bytes:
                                uploaded.bytes,

                            isInline:
                                false,

                            contentId:
                                null,
                        },
                    });
            }
        }

        /*
 * Si el agente responde al cliente, cancelamos cualquier recordatorio
 * automático asociado al ticket.
 *
 * Esto cubre:
 * - Recordatorio por ticket PENDING.
 * - Recordatorio por respuesta del solicitante.
 *
 * Las notas internas NO cancelan el recordatorio,
 * porque no son una respuesta real al solicitante.
 */
        if (!isInternal) {
            // Cancela los avisos del ticket de TODOS los técnicos (no solo el asignado).
            try {
                await cancelarRecordatoriosTicket(ticketId);
            } catch (err) {
                console.error(
                    "⚠️ Error cancelando recordatorios automáticos al responder ticket:",
                    err
                );
            }
        }

        //  Enviar email al cliente (solo si no es nota interna)
        if (!isInternal && toEmails.length > 0) {

            const tecnico = ticket.assignee ?? null;

            const areaTecnicoNormalizada = normalizarAreaTecnico(
                tecnico?.area
            );

            const tecnicoRender = tecnico
                ? {
                    nombre: tecnico.nombre,
                    email: tecnico.email,
                    cargo: tecnico.cargo,
                    area: areaTecnicoNormalizada,
                    firmaPath: tecnico.firma?.path ?? null,
                }
                : null;

            const rendered = await ticketEmailTemplateService.render({
                key: "AGENT_REPLY",
                tecnico: tecnicoRender,
                vars: {
                    nombre:
                        ticket.requester?.nombre || "Cliente",
                    ticketId:
                        ticket.id,
                    subject:
                        ticket.subject,
                    bodyOriginal:
                        "",
                    messageHtml:
                        ticketEmailTemplateService.textToHtml(message || ""),
                    nombreTecnico:
                        tecnico?.nombre || "Equipo de Soporte Técnico",
                    emailTecnico:
                        tecnico?.email || "soporte@rids.cl",
                    cargoTecnico:
                        tecnico?.cargo || "Soporte Técnico",
                    areaTecnico:
                        areaTecnicoNormalizada,
                },
            });

            const emailAttachments = files?.length
                ? files.map((file) => ({
                    name: file.originalname,
                    contentType: file.mimetype || "application/octet-stream",
                    contentBytes: file.buffer.toString("base64"),
                }))
                : [];

            if (rendered.isEnabled) {
                const lastInboundMessage = [...ticket.messages]
                    .reverse()
                    .find(
                        (m) =>
                            m.direction === MessageDirection.INBOUND &&
                            m.sourceMessageId
                    );

                let originalGraphMessageId: string | null = null;

                if (lastInboundMessage?.sourceMessageId) {
                    const processed = await prisma.processedInboundEmail.findUnique({
                        where: {
                            sourceMessageId: lastInboundMessage.sourceMessageId,
                        },
                        select: {
                            graphMessageId: true,
                        },
                    });

                    originalGraphMessageId = processed?.graphMessageId ?? null;
                }

                let sentInternetMessageId: string | null = null;

                if (originalGraphMessageId) {
                    const sent = await graphReaderService.replyToGraphMessage({
                        originalGraphMessageId,
                        to: toEmails,
                        cc: ccEmails,
                        bodyHtml: rendered.bodyHtml,
                        attachments: emailAttachments,
                    });

                    sentInternetMessageId = sent.internetMessageId;
                } else {
                    await graphReaderService.sendReplyEmail({
                        to: toEmails,
                        cc: ccEmails,
                        subject: rendered.subject,
                        bodyHtml: rendered.bodyHtml,
                        attachments: emailAttachments,
                    });
                }

                if (createdMessageId && sentInternetMessageId) {
                    await prisma.ticketMessage.update({
                        where: { id: createdMessageId },
                        data: {
                            sourceMessageId: sentInternetMessageId,
                        },
                    });
                }
            }
        }
        bus.emit("ticket.updated", {
            ticketId,
            source: "agent_reply",
        });

        return res.status(200).json({
            ok: true,
            message: "Respuesta enviada correctamente",
        });
    } catch (error: any) {
        console.error("❌ Error al responder ticket:", error);

        return res.status(500).json({
            ok: false,
            message: "No se pudo responder el ticket",
            detail:
                process.env.NODE_ENV === "production"
                    ? undefined
                    : error?.message || "Error interno del servidor",
        });
    }
}

// Listar tickets con filtros
export async function listTickets(req: Request, res: Response) {
    try {
        const {
            status,
            priority,
            assigneeId,
            empresaId,
            area,
            search,
            page = "1",
            pageSize = "30",
            from,
            to,
            iaNoTicket,
        } = req.query;

        const user = (req as any).user;
        const isCliente = user?.rol === "CLIENTE";

        const pageNum = Math.max(Number(page), 1);
        const take = Math.min(Number(pageSize) || 30, 100);
        const skip = (pageNum - 1) * take;

        const whereActual: Prisma.TicketWhereInput = {
            deletedAt: null,
            AND: [],
        };

        // ── Filtro de empresa ─────────────────────────────────────────────────
        if (isCliente) {
            // CLIENTE: forzar su empresa, ignorar cualquier query param
            if (!user.empresaId) {
                return res.status(403).json({
                    ok: false,
                    message: "Tu cuenta no tiene empresa asociada",
                });
            }
            whereActual.empresaId = user.empresaId;
        } else {
            // Roles internos: filtro opcional por empresaId en query
            if (empresaId) whereActual.empresaId = Number(empresaId);
        }

        // ── Filtros internos (ignorados para CLIENTE) ─────────────────────────
        const validStatuses = Object.values(TicketStatus);

        if (
            status &&
            status !== "ALL" &&
            validStatuses.includes(status as TicketStatus)
        ) {
            whereActual.status = status as TicketStatus;
        }

        if (!isCliente) {
            if (priority) {
                whereActual.priority = priority as TicketPriority;
            }

            if (assigneeId) {
                whereActual.assigneeId = Number(assigneeId);
            }

            if (String(iaNoTicket ?? "") === "1") {
                whereActual.aiNoTicket = true;
            }

            if (
                area &&
                String(area).trim() &&
                String(area).trim().toUpperCase() !== "TODAS"
            ) {
                whereActual.assignee = {
                    is: {
                        area: {
                            equals: String(area).trim(),
                            mode: "insensitive",
                        },
                    },
                };
            }
        }

        // ── Búsqueda (disponible para todos) ──────────────────────────────────
        if (search) {
            const searchValue = String(search).trim();
            const searchNumber = Number(searchValue);

            whereActual.OR = [
                { subject: { contains: searchValue, mode: "insensitive" } },
                { fromEmail: { contains: searchValue, mode: "insensitive" } },
                { empresa: { nombre: { contains: searchValue, mode: "insensitive" } } },
                { requester: { nombre: { contains: searchValue, mode: "insensitive" } } },
                { requester: { email: { contains: searchValue, mode: "insensitive" } } },
                {
                    messages: {
                        some: {
                            bodyText: { contains: searchValue, mode: "insensitive" },
                            /* CLIENTE: la búsqueda no mira notas internas */
                            ...(isCliente ? { isInternal: false } : {}),
                        },
                    },
                },
                ...(Number.isInteger(searchNumber) ? [{ id: searchNumber }] : []),
            ];
        }

        // ── Rango de fechas (disponible para todos) ───────────────────────────
        if (from || to) {
            whereActual.lastActivityAt = {
                ...(from && { gte: new Date(from as string) }),
                ...(to && { lt: new Date(to as string) }),
            };
        }

        // ── Área (solo roles internos) ────────────────────────────────────────
        const isClosedFilter = status === TicketStatus.CLOSED;

        const orderBy: Prisma.TicketOrderByWithRelationInput[] = isClosedFilter
            ? [{ closedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }]
            : [{ createdAt: "desc" }];

        // ── Ejecutar query ────────────────────────────────────────────────────
        const includeForList = {
            empresa: {
                select: {
                    nombre: true,
                },
            },
            assignee: {
                select: {
                    id_tecnico: true,
                    nombre: true,
                },
            },
            requester: {
                select: {
                    nombre: true,
                    email: true,
                },
            },
            messages: {
                orderBy: {
                    createdAt: "desc" as const,
                },
                take: 1,
                select: {
                    direction: true,
                    isInternal: true,
                    createdAt: true,
                },
            },

            events: {
                where: {
                    type: {
                        in: [
                            TicketEventType.ASSIGNED,
                            TicketEventType.STATUS_CHANGED,
                        ],
                    },
                },
                select: {
                    type: true,
                    oldValue: true,
                    newValue: true,
                    createdAt: true,
                },
                orderBy: {
                    createdAt: "asc" as const,
                },
            },
        };

        const whereCounts: Prisma.TicketWhereInput = {
            ...whereActual,
        };

        delete (whereCounts as any).status;

        const [tickets, total, statusCounts, slaConfig] =
            await Promise.all([
                prisma.ticket.findMany({
                    where: whereActual,
                    include: includeForList,
                    orderBy,
                    skip,
                    take,
                }),

                prisma.ticket.count({
                    where: whereActual,
                }),

                prisma.ticket.groupBy({
                    by: ["status"],
                    where: whereCounts,
                    _count: {
                        status: true,
                    },
                }),

                getSlaConfigFromDB(),
            ]);

        const counts: Record<string, number> = {};

        statusCounts.forEach((item) => {
            counts[item.status] = item._count.status;
        });

        const formattedTickets = tickets.map((ticket) => {
            const sla = buildTicketSla(ticket, slaConfig);
            const messages = (ticket.messages ?? []).map((m: any) => ({
                direction: m.direction,
                isInternal: m.isInternal,
                createdAt: m.createdAt,
            }));

            const lastMsg = messages[0];
            let lastMessageDirection: MessageDirection | "INTERNAL" | null = null;
            if (lastMsg) {
                lastMessageDirection = lastMsg.isInternal
                    ? "INTERNAL"
                    : lastMsg.direction ?? null;
            }

            /* CLIENTE: sin campos de IA (igual que en getTicketById) */
            const camposIa = isCliente
                ? {
                    aiSummary: null,
                    aiSummaryAt: null,
                    aiSummaryDetalle: null,
                    aiNoTicket: null,
                    aiNoTicketTipo: null,
                    aiNoTicketMotivo: null,
                }
                : {};

            return { ...ticket, ...camposIa, messages, lastMessageDirection, sla };
        });

        return res.json({
            ok: true,
            page: pageNum,
            pageSize: take,
            total,
            totalPages: Math.ceil(total / take),
            tickets: formattedTickets,
            counts,
        });
    } catch (error) {
        console.error("[helpdesk] listTickets error:", error);
        return res.status(500).json({ ok: false, message: "Error al listar tickets" });
    }
}

// Obtener ticket por ID
export async function getTicketById(req: Request, res: Response) {
    try {
        const ticketId = Number(req.params.id);

        if (!ticketId || Number.isNaN(ticketId)) {
            return res.status(400).json({ ok: false, message: "ID de ticket inválido" });
        }

        const ticket = await prisma.ticket.findFirst({
            where: {
                id: ticketId,
                deletedAt: null,
            },
            include: {
                empresa: true,
                requester: true,
                assignee: true,

                messages: {
                    orderBy: {
                        createdAt: "desc",
                    },
                    include: {
                        attachments: true,
                    },
                },

                events: {
                    where: {
                        type: {
                            in: [
                                TicketEventType.ASSIGNED,
                                TicketEventType.STATUS_CHANGED,
                            ],
                        },
                    },
                    select: {
                        type: true,
                        oldValue: true,
                        newValue: true,
                        createdAt: true,
                    },
                    orderBy: {
                        createdAt: "asc",
                    },
                },
            },
        });

        if (!ticket) {
            return res.status(404).json({ ok: false, message: "Ticket no encontrado" });
        }

        // ── Verificar que CLIENTE solo vea tickets de su empresa ──────────────
        const user = (req as any).user;
        if (user?.rol === "CLIENTE") {
            if (ticket.empresaId !== user.empresaId) {
                return res.status(403).json({ ok: false, message: "No autorizado" });
            }
        }

        // ── Auto-asignación (solo para roles internos) ────────────────────────
        const agentId = req.user?.id ?? null;
        const isCliente = user?.rol === "CLIENTE";
        let ticketFinal = ticket;

        /* CLIENTE: sin notas internas ni sus adjuntos (antes solo las ocultaba el frontend) */
        if (isCliente) {
            ticketFinal = {
                ...ticket,
                messages: ticket.messages.filter((m) => !m.isInternal),
                aiSummary: null,
                aiSummaryAt: null,
                aiSummaryDetalle: null,
                aiNoTicket: null,
                aiNoTicketTipo: null,
                aiNoTicketMotivo: null,
            };
        }

        if (!isCliente) {
            const tecnicoActual = agentId
                ? await prisma.tecnico.findUnique({
                    where: {
                        id_tecnico: agentId,
                    },
                    select: {
                        id_tecnico: true,
                        status: true,
                        rol: true,
                    },
                })
                : null;

            const rolActual = String(
                tecnicoActual?.rol ?? ""
            )
                .trim()
                .toUpperCase();

            const puedeAutoAsignar =
                Boolean(tecnicoActual?.status) &&
                HELPDESK_ASSIGN_ALLOWED_ROLES.includes(
                    rolActual as typeof HELPDESK_ASSIGN_ALLOWED_ROLES[number]
                );

            if (!ticket.assigneeId && tecnicoActual?.status && puedeAutoAsignar) {
                try {
                    await prisma.$transaction(async (tx) => {
                        await tx.ticket.update({
                            where: {
                                id: ticket.id,
                            },
                            data: {
                                assigneeId: tecnicoActual.id_tecnico,
                                lastActivityAt: new Date(),
                            },
                        });

                        await tx.ticketEvent.create({
                            data: {
                                ticketId: ticket.id,
                                type: TicketEventType.ASSIGNED,
                                oldValue: null,
                                newValue: String(tecnicoActual.id_tecnico),
                                actorType: TicketActorType.AGENT,
                                actorId: tecnicoActual.id_tecnico,
                            },
                        });
                    });

                    const updatedTicket = await prisma.ticket.findUnique({
                        where: {
                            id: ticket.id,
                        },
                        include: {
                            empresa: true,
                            requester: true,
                            assignee: true,

                            messages: {
                                orderBy: {
                                    createdAt: "desc",
                                },
                                include: {
                                    attachments: true,
                                },
                            },

                            events: {
                                where: {
                                    type: {
                                        in: [
                                            TicketEventType.ASSIGNED,
                                            TicketEventType.STATUS_CHANGED,
                                        ],
                                    },
                                },
                                select: {
                                    // Necesario para calcular inicio de SLA y pausas por estado pendiente
                                    type: true,

                                    // Necesario porque buildTicketSla espera oldValue en los eventos
                                    oldValue: true,

                                    // Necesario para detectar asignaciones y cambios hacia/desde PENDING
                                    newValue: true,

                                    // Necesario para calcular fechas de inicio y duración de pausas SLA
                                    createdAt: true,
                                },
                                orderBy: {
                                    createdAt: "asc",
                                },
                            },
                        },
                    });

                    if (updatedTicket) {
                        ticketFinal = updatedTicket;
                    }

                    bus.emit("ticket.updated", {
                        ticketId: ticket.id,
                        changes: {
                            assigneeId: tecnicoActual.id_tecnico,
                        },
                        source: "auto_assign_on_open",
                    });

                    void sendTicketAssignedEmail(ticket.id).catch((err) => {
                        console.error(
                            "⚠️ Error enviando correo de autoasignación:",
                            err
                        );
                    });
                } catch (error) {
                    console.error(
                        "[helpdesk] error al auto-asignar ticket:",
                        error
                    );
                }
            }
        }

        const slaConfig = await getSlaConfigFromDB();
        const sla = buildTicketSla(ticketFinal, slaConfig);

        const supportEmail = (process.env.EMAIL_USER || "").trim().toLowerCase();

        const replyRecipients = buildReplyRecipients(
            ticketFinal.messages.map((m) => ({
                direction: m.direction,
                fromEmail: m.fromEmail,
                toEmail: m.toEmail,
                cc: m.cc,
            })),
            supportEmail,
            ticketFinal.requester?.email ?? ticketFinal.fromEmail ?? null
        );

        return res.json({
            ok: true,
            ticket: { ...ticketFinal, sla, replyRecipients },
        });
    } catch (error) {
        console.error("[helpdesk] getTicketById error:", error);
        return res.status(500).json({ ok: false, message: "Error al obtener ticket" });
    }
}

// Actualizar ticket (status, priority, assignee)
export async function updateTicket(req: Request, res: Response) {
    try {
        const ticketId = Number(req.params.id);
        const { status, priority, assigneeId } = req.body;
        const agentId = req.user?.id;

        if (!ticketId) {
            return res.status(400).json({
                ok: false,
                message: "Ticket inválido",
            });
        }

        const ticket = await prisma.ticket.findUnique({
            where: { id: ticketId },
        });

        if (!ticket) {
            return res.status(404).json({
                ok: false,
                message: "Ticket no encontrado",
            });
        }

        const isTryingToAssign =
            assigneeId !== undefined && assigneeId !== ticket.assigneeId;

        if (isTryingToAssign) {
            const allowed = await canAssignTickets(agentId);

            if (!allowed) {
                return res.status(403).json({
                    ok: false,
                    message: "No tienes permisos para asignar o reasignar tickets",
                });
            }
        }

        const now = new Date();

        const updateData: any = {};

        const events: any[] = [];

        /* ================== STATUS ================== */
        if (status && status !== ticket.status) {
            updateData.status = status;

            if (status === TicketStatus.RESOLVED) {
                if (!ticket.resolvedAt) {
                    updateData.resolvedAt = now;
                }

                updateData.lastActivityAt = now;
            }

            if (status === TicketStatus.CLOSED) {
                if (!ticket.closedAt) {
                    updateData.closedAt = now;
                }

                if (!ticket.resolvedAt) {
                    updateData.resolvedAt = now;
                }

                updateData.lastActivityAt = now;
            }

            events.push({
                ticketId,
                type: TicketEventType.STATUS_CHANGED,
                oldValue: ticket.status,
                newValue: status,
                actorType: agentId
                    ? TicketActorType.AGENT
                    : TicketActorType.SYSTEM,
                actorId: agentId ?? null,

            });
        }

        /* ================== PRIORITY ================== */
        if (priority && priority !== ticket.priority) {
            updateData.priority = priority;

            events.push({
                ticketId,
                type: TicketEventType.PRIORITY_CHANGED,
                oldValue: ticket.priority,
                newValue: priority,
                actorType: agentId
                    ? TicketActorType.AGENT
                    : TicketActorType.SYSTEM,
                actorId: agentId ?? null,

            });
        }

        /* ================== ASSIGNEE ================== */
        if (assigneeId !== undefined && assigneeId !== ticket.assigneeId) {
            updateData.assigneeId = assigneeId;

            if (assigneeId && ticket.status === TicketStatus.NEW) {
                updateData.status = TicketStatus.OPEN;
            }

            events.push({
                ticketId,
                type: TicketEventType.ASSIGNED,
                oldValue: ticket.assigneeId?.toString() ?? null,
                newValue: assigneeId?.toString() ?? null,
                actorType: agentId
                    ? TicketActorType.AGENT
                    : TicketActorType.SYSTEM,
                actorId: agentId ?? null,
            });
        }

        if (Object.keys(updateData).length === 0) {
            return res.json({
                ok: true,
                message: "No hubo cambios",
            });
        }

        await prisma.$transaction(async (tx) => {
            await tx.ticket.update({
                where: { id: ticketId },
                data: updateData,
            });

            if (events.length) {
                await tx.ticketEvent.createMany({ data: events });
            }
        });

        /*
         * Si el ticket cambia a PENDING, creamos/actualizamos el recordatorio
         * antes de responder al frontend.
         *
         * Esto permite que la campana se actualice inmediatamente y no solo
         * cuando el usuario la abre manualmente.
         */
        if (status === TicketStatus.PENDING && status !== ticket.status) {
            void sendTicketPendingEmail(ticketId).catch((err) => {
                console.error(
                    "⚠️ Error enviando correo de ticket pendiente:",
                    err
                );
            });

            const tecnicoDestino =
                assigneeId !== undefined
                    ? assigneeId
                    : ticket.assigneeId;

            if (tecnicoDestino) {
                const recordatorioAt = new Date(
                    Date.now() + 60 * 60 * 1000
                );

                try {
                    await sincronizarRecordatorioTicket({
                        ticketId,
                        tecnicoId: tecnicoDestino,
                        titulo: `Revisar ticket pendiente #${ticketId}`,
                        descripcion: ticket.subject,
                        recordatorioAt,
                    });
                } catch (err) {
                    console.error(
                        "⚠️ Error creando recordatorio automático de ticket pendiente:",
                        err
                    );
                }
            }
        }

        /*
 * Si el ticket cambia a un estado distinto de PENDING,
 * cancelamos cualquier recordatorio automático asociado.
 *
 * Esto cubre:
 * - PENDING → OPEN
 * - PENDING → CLOSED
 * - OPEN → CLOSED después de respuesta del solicitante
 * - OPEN → RESOLVED después de respuesta del solicitante
 */
        if (
            status &&
            status !== TicketStatus.PENDING &&
            status !== ticket.status
        ) {
            const tecnicoDestino =
                assigneeId !== undefined
                    ? assigneeId
                    : ticket.assigneeId ?? agentId ?? null;

            if (tecnicoDestino) {
                try {
                    await sincronizarRecordatorioTicket({
                        ticketId,
                        tecnicoId: tecnicoDestino,
                        recordatorioAt: null,
                    });
                } catch (err) {
                    console.error(
                        "⚠️ Error cancelando recordatorio automático de ticket:",
                        err
                    );
                }
            }
        }

        /*
         * Al cerrar o resolver: cancelar los avisos del ticket de TODOS los técnicos
         * («Nuevo ticket», «Solicitante respondió», «Revisar pendiente»).
         */
        if (
            (status === TicketStatus.CLOSED || status === TicketStatus.RESOLVED) &&
            status !== ticket.status
        ) {
            try {
                await cancelarRecordatoriosTicket(ticketId);
            } catch (err) {
                console.error(
                    "⚠️ Error cancelando recordatorios automáticos al cerrar ticket:",
                    err
                );
            }
        }

        const assigneeChanged =
            assigneeId !== undefined &&
            assigneeId !== ticket.assigneeId &&
            assigneeId !== null;

        if (assigneeChanged) {
            void sendTicketAssignedEmail(ticketId).catch((err) => {
                console.error(
                    "⚠️ Error enviando correo de asignación:",
                    err
                );
            });
        }

        if (status && status !== ticket.status) {
            bus.emit("ticket.status_changed", {
                ticketId,
                subject: ticket.subject,
                oldStatus: ticket.status,
                newStatus: status,
                changedBy: agentId ?? null,
            });
        }

        bus.emit("ticket.updated", {
            ticketId,
            changes: {
                status,
                priority,
                assigneeId,
            },
        });

        return res.json({
            ok: true,
            message: "Ticket actualizado correctamente",
        });
    } catch (error) {
        console.error("[helpdesk] updateTicket error:", error);
        return res.status(500).json({
            ok: false,
            message: "Error al actualizar ticket",
        });
    }
}

/* ===================== INBOUND EMAIL ===================== */
// Endpoint para recibir emails entrantes desde Graph API (configurado en Azure como webhook)
export async function inboundEmail(req: Request, res: Response) {
    try {
        const { from, subject, text } = req.body;

        if (!from || !text) {
            return res.status(400).json({
                ok: false,
                message: "Email inválido",
            });
        }

        // Extraer dominio limpio
        const domain = from
            ?.split("@")[1]
            ?.replace(/[>"\s]/g, "")
            ?.toLowerCase();

        if (!domain) {
            return res.status(400).json({
                ok: false,
                message: "No se pudo obtener dominio",
            });
        }

        // Buscar mapping
        const mapping = await prisma.fdSourceMap.findFirst({
            where: { domain }
        });

        let empresa: { nombre: string; id_empresa: number; tieneSucursales: boolean; razonSocial: string | null; dominios: string[] } | null = null;

        if (mapping?.ticketOrgId) {
            const org = await prisma.ticketOrg.findUnique({
                where: { id: mapping.ticketOrgId }
            });

            if (org) {
                empresa = await prisma.empresa.findFirst({
                    where: { nombre: org.name }
                });
            }
        }

        if (!empresa) {
            console.warn("⚠ Empresa no encontrada para dominio:", domain);
        }

        // Buscar solicitante EXISTENTE (NO crear)
        const requester = await prisma.solicitante.findFirst({
            where: {
                email: from,
                ...(empresa?.id_empresa && {
                    empresaId: empresa.id_empresa
                }),
                isActive: true,
            },
        });

        // Crear ticket (con o sin requester)
        const ticket = await prisma.ticket.create({
            data: {
                publicId: crypto.randomUUID(),
                subject: subject || "Sin asunto",
                status: TicketStatus.NEW,
                priority: TicketPriority.NORMAL,
                channel: "EMAIL",

                ...(empresa?.id_empresa && {
                    empresaId: empresa.id_empresa
                }),

                requesterId: requester?.id_solicitante ?? null,
                fromEmail: from,

                lastActivityAt: new Date(),
            },
        });

        // Mensaje inicial
        await prisma.ticketMessage.create({
            data: {
                ticketId: ticket.id,
                direction: MessageDirection.INBOUND,
                bodyText: text,
                isInternal: false,
                fromEmail: from,
            },
        });

        // Evento
        await prisma.ticketEvent.create({
            data: {
                ticketId: ticket.id,
                type: TicketEventType.CREATED,
                actorType: TicketActorType.SYSTEM,
            },
        });

        bus.emit("ticket.created", {
            id: ticket.id,
            publicId: ticket.publicId,
            subject: ticket.subject,
            empresaId: ticket.empresaId,
            priority: ticket.priority,
            channel: "EMAIL",
            from,
        });

        return res.json({
            ok: true,
            ticketId: ticket.id,
            requesterAssigned: Boolean(requester),
        });
    } catch (error) {
        console.error("[helpdesk] inboundEmail error:", error);
        return res.status(500).json({
            ok: false,
            message: "Error procesando email entrante",
        });
    }
}

// GET /helpdesk/attachments/:id/download
// Endpoint para descargar adjuntos de tickets (firmas, archivos, etc.)
export async function downloadTicketAttachment(req: Request, res: Response) {
    try {
        const attachmentId = Number(req.params.attachmentId);

        if (!attachmentId || Number.isNaN(attachmentId)) {
            return res.status(400).json({
                ok: false,
                message: "Adjunto inválido",
            });
        }

        const att = await prisma.ticketAttachment.findUnique({
            where: { id: attachmentId },
            include: {
                message: {
                    include: {
                        ticket: {
                            select: {
                                id: true,
                                empresaId: true,
                            },
                        },
                    },
                },
            },
        });

        if (!att) {
            return res.status(404).json({
                ok: false,
                message: "Adjunto no encontrado",
            });
        }

        /* CLIENTE: solo adjuntos de tickets de su empresa y que no sean de notas internas */
        const usuario = (req as any).user;

        if (usuario?.rol === "CLIENTE") {
            if (
                att.message.ticket.empresaId !== usuario.empresaId ||
                att.message.isInternal
            ) {
                return res.status(403).json({ ok: false, message: "No autorizado" });
            }
        }

        if (!att.url) {
            return res.status(404).json({
                ok: false,
                message: "El adjunto no tiene ruta de archivo",
            });
        }

        let buffer: Buffer;
        let contentType = att.mimeType || "application/octet-stream";

        if (/^https?:\/\//i.test(att.url)) {
            const response = await fetch(att.url);

            if (!response.ok) {
                return res.status(404).json({
                    ok: false,
                    message: "No se pudo obtener el archivo",
                });
            }

            buffer = Buffer.from(await response.arrayBuffer());

            contentType =
                response.headers.get("content-type") ||
                att.mimeType ||
                "application/octet-stream";
        } else {
            const { data, error } = await supabaseAdmin.storage
                .from(TICKET_ATTACHMENTS_BUCKET)
                .download(att.url);

            if (error || !data) {
                console.error("[helpdesk] error descargando adjunto desde Supabase:", {
                    attachmentId,
                    bucket: TICKET_ATTACHMENTS_BUCKET,
                    url: att.url,
                    error,
                });

                return res.status(404).json({
                    ok: false,
                    message: "Archivo adjunto no encontrado en Supabase",
                });
            }

            const arrayBuffer = await data.arrayBuffer();
            buffer = Buffer.from(arrayBuffer);

            contentType =
                data.type ||
                att.mimeType ||
                "application/octet-stream";
        }

        const filename = att.filename || "adjunto";

        res.setHeader("Content-Type", contentType);
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`
        );
        res.setHeader("Content-Length", String(buffer.length));

        return res.send(buffer);
    } catch (error) {
        console.error("[helpdesk] downloadTicketAttachment error:", error);

        return res.status(500).json({
            ok: false,
            message: "Error al descargar adjunto",
        });
    }
}

// GET /helpdesk/external-image
// Proxy para mostrar imágenes externas (ej. en plantillas de email) sin exponer el URL directo al cliente
export async function proxyExternalImage(req: Request, res: Response) {
    const rawUrl = req.query.url as string;
    if (!rawUrl) return res.sendStatus(400);

    const url = decodeURIComponent(rawUrl);

    try {
        const response = await fetch(url, {
            headers: {
                "User-Agent": "Mozilla/5.0",
                "Accept": "image/*",
            },
        });

        if (!response.ok) return res.sendStatus(404);

        const buffer = Buffer.from(await response.arrayBuffer());

        res.setHeader("Content-Type", response.headers.get("content-type") || "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");

        return res.send(buffer);
    } catch (err) {
        console.error("❌ proxyExternalImage error", err);
        return res.sendStatus(500);
    }
}

// Endpoint para actualizar múltiples tickets a la vez (status, técnico asignado)
export async function bulkUpdateTickets(req: Request, res: Response) {
    try {
        const { ticketIds, status, assigneeId } = req.body;

        const agentId = req.user?.id ?? null;

        if (assigneeId !== undefined) {
            const allowed = await canAssignTickets(agentId);

            if (!allowed) {
                return res.status(403).json({
                    ok: false,
                    message: "No tienes permisos para asignar o reasignar tickets",
                });
            }
        }

        if (!ticketIds?.length) {
            return res.status(400).json({ ok: false });
        }

        const ticketsBefore = await prisma.ticket.findMany({
            where: {
                id: {
                    in: ticketIds,
                },
            },
            select: {
                id: true,

                // Necesario para crear el recordatorio automático con contexto.
                subject: true,

                // Necesario para asignar el recordatorio al técnico correspondiente.
                assigneeId: true,

                // Necesario para saber si realmente cambió a PENDING o salió de PENDING.
                status: true,

                // Necesario para impedir PENDING sin respuesta al cliente.
                firstResponseAt: true,

                resolvedAt: true,
                closedAt: true,
            },
        });

        const now = new Date();

        await prisma.$transaction(async (tx) => {
            for (const ticket of ticketsBefore) {
                const updateData: Prisma.TicketUpdateInput = {};

                if (status) {
                    updateData.status = status;
                    updateData.lastActivityAt = now;

                    if (status === TicketStatus.CLOSED) {
                        updateData.closedAt = ticket.closedAt ?? now;
                        updateData.resolvedAt = ticket.resolvedAt ?? now;
                    }
                }

                const assigneeChanged =
                    assigneeId !== undefined &&
                    assigneeId !== ticket.assigneeId;

                if (assigneeChanged) {
                    updateData.assignee = assigneeId
                        ? {
                            connect: {
                                id_tecnico: assigneeId,
                            },
                        }
                        : {
                            disconnect: true,
                        };

                    if (
                        assigneeId &&
                        ticket.status === TicketStatus.NEW &&
                        !status
                    ) {
                        updateData.status = TicketStatus.OPEN;
                    }
                }

                await tx.ticket.update({
                    where: {
                        id: ticket.id,
                    },
                    data: updateData,
                });

                if (status && status !== ticket.status) {
                    await tx.ticketEvent.create({
                        data: {
                            ticketId: ticket.id,
                            type: TicketEventType.STATUS_CHANGED,
                            oldValue: ticket.status,
                            newValue: status,
                            actorType: agentId
                                ? TicketActorType.AGENT
                                : TicketActorType.SYSTEM,
                            actorId: agentId,
                        },
                    });
                }

                if (assigneeChanged) {
                    await tx.ticketEvent.create({
                        data: {
                            ticketId: ticket.id,
                            type: TicketEventType.ASSIGNED,
                            oldValue:
                                ticket.assigneeId?.toString() ?? null,
                            newValue:
                                assigneeId?.toString() ?? null,
                            actorType: agentId
                                ? TicketActorType.AGENT
                                : TicketActorType.SYSTEM,
                            actorId: agentId,
                        },
                    });
                }
            }
        });

        // Si se marcaron tickets como PENDING de forma masiva,
        // enviamos un aviso por correo para cada ticket que realmente cambió de estado.
        if (status === TicketStatus.PENDING) {
            const pendingTicketIds = ticketsBefore
                .filter((ticket) => ticket.status !== TicketStatus.PENDING)
                .map((ticket) => ticket.id);

            void Promise.allSettled(
                pendingTicketIds.map(async (ticketId) => {
                    try {
                        await sendTicketPendingEmail(ticketId);
                    } catch (error) {
                        /*
                         * Guardamos el ticketId dentro del error para no depender
                         * de pendingTicketIds[index], que TypeScript considera
                         * posiblemente undefined.
                         */
                        console.error(
                            `⚠️ Error enviando correo de pendiente para ticket #${ticketId}:`,
                            error
                        );

                        throw error;
                    }
                })
            );
        }

        /*
 * Si se marcaron tickets como PENDING de forma masiva,
 * creamos un recordatorio automático para cada ticket que realmente cambió.
 */
        if (status === TicketStatus.PENDING) {
            const ticketsPendientesParaRecordatorio = ticketsBefore.filter(
                (ticket): ticket is typeof ticket & { assigneeId: number } =>
                    ticket.status !== TicketStatus.PENDING &&
                    typeof ticket.assigneeId === "number"
            );

            await Promise.allSettled(
                ticketsPendientesParaRecordatorio.map(async (ticket) => {
                    const recordatorioAt = new Date(
                        Date.now() + 60 * 60 * 1000
                    );

                    try {
                        await sincronizarRecordatorioTicket({
                            ticketId: ticket.id,
                            tecnicoId: ticket.assigneeId,
                            titulo: `Revisar ticket pendiente #${ticket.id}`,
                            descripcion: ticket.subject,
                            recordatorioAt,
                        });
                    } catch (error) {
                        console.error(
                            `⚠️ Error creando recordatorio automático para ticket #${ticket.id}:`,
                            error
                        );

                        throw error;
                    }
                })
            );
        }

        /*
 * Si tickets que estaban en PENDING pasan a otro estado,
 * cancelamos sus recordatorios automáticos asociados.
 */
        if (status && status !== TicketStatus.PENDING) {
            const ticketsQueSalenDePendiente = ticketsBefore.filter(
                (ticket): ticket is typeof ticket & { assigneeId: number } =>
                    ticket.status === TicketStatus.PENDING &&
                    typeof ticket.assigneeId === "number"
            );

            await Promise.allSettled(
                ticketsQueSalenDePendiente.map(async (ticket) => {
                    try {
                        await sincronizarRecordatorioTicket({
                            ticketId: ticket.id,
                            tecnicoId: ticket.assigneeId,
                            recordatorioAt: null,
                        });
                    } catch (error) {
                        console.error(
                            `⚠️ Error cancelando recordatorio automático para ticket #${ticket.id}:`,
                            error
                        );

                        throw error;
                    }
                })
            );
        }

        /*
 * Cierre/resolución masiva: cancelar los avisos de esos tickets
 * de TODOS los técnicos.
 */
        if (status === TicketStatus.CLOSED || status === TicketStatus.RESOLVED) {
            try {
                await cancelarRecordatoriosTicket(ticketsBefore.map((t) => t.id));
            } catch (err) {
                console.error(
                    "⚠️ Error cancelando recordatorios automáticos en cierre masivo:",
                    err
                );
            }
        }

        if (status) {
            bus.emit("ticket.bulk_status_changed", {
                ticketIds,
                newStatus: status,
            });
        }

        bus.emit("ticket.updated", {
            source: "bulk_merge",
            ticketIds,
            changes: {
                status,
                assigneeId,
            },
        });

        if (assigneeId !== undefined && assigneeId !== null) {
            const changedTicketIds = ticketsBefore
                .filter(
                    (ticket) =>
                        ticket.assigneeId !== assigneeId
                )
                .map((ticket) => ticket.id);

            void Promise.allSettled(
                changedTicketIds.map((ticketId) =>
                    sendTicketAssignedEmail(ticketId)
                )
            ).then((results) => {
                results.forEach((result, index) => {
                    if (result.status !== "rejected") return;

                    console.error(
                        `⚠️ Error enviando correo de asignación para ticket #${changedTicketIds[index]}:`,
                        result.reason
                    );
                });
            });
        }

        return res.json({ ok: true });
    } catch (err) {
        console.error("[helpdesk] bulkUpdateTickets error:", err);
        return res.status(500).json({ ok: false });
    }
}

// Endpoint para fusionar múltiples tickets en uno solo (moviendo mensajes y cerrando los tickets secundarios)
export async function bulkMergeTickets(req: Request, res: Response) {
    try {
        const { mainTicketId, ticketIds } = req.body;

        if (!mainTicketId || !ticketIds || ticketIds.length < 2) {
            return res.status(400).json({
                ok: false,
                message: "Datos inválidos para fusión",
            });
        }

        const otherTickets = ticketIds.filter((id: number) => id !== mainTicketId);

        await prisma.$transaction(async (tx) => {

            for (const id of otherTickets) {

                // Obtener ticket actual
                const ticketToMerge = await tx.ticket.findUnique({
                    where: { id },
                });

                if (!ticketToMerge) continue;

                // Mover mensajes
                await tx.ticketMessage.updateMany({
                    where: { ticketId: id },
                    data: { ticketId: mainTicketId },
                });

                // Cerrar ticket secundario
                await tx.ticket.update({
                    where: { id },
                    data: {
                        status: TicketStatus.CLOSED,
                        closedAt: new Date(),
                    },
                });

                // Crear evento correcto
                await tx.ticketEvent.create({
                    data: {
                        ticketId: id,
                        type: TicketEventType.STATUS_CHANGED,
                        oldValue: ticketToMerge.status,
                        newValue: TicketStatus.CLOSED,
                        actorType: TicketActorType.SYSTEM,
                    },
                });
            }
            await tx.ticket.update({
                where: { id: mainTicketId },
                data: {
                    lastActivityAt: new Date(),
                },
            });

        });

        // Los tickets fusionados quedan CLOSED: cancelar sus avisos (todos los técnicos).
        try {
            await cancelarRecordatoriosTicket(otherTickets.map(Number));
        } catch (err) {
            console.error(
                "⚠️ Error cancelando recordatorios automáticos al fusionar tickets:",
                err
            );
        }

        bus.emit("ticket.updated", {
            source: "bulk_update",
            mainTicketId,
            ticketIds,
        });

        return res.json({ ok: true });

    } catch (error) {
        console.error("bulkMergeTickets error:", error);
        return res.status(500).json({
            ok: false,
            message: "Error al fusionar tickets",
        });
    }
}

// Endpoint para eliminar un ticket (y todos sus mensajes, adjuntos y eventos relacionados) 
export async function deleteTicket(req: Request, res: Response) {
    try {
        const ticketId = Number(req.params.id);

        if (!ticketId) {
            return res.status(400).json({
                ok: false,
                message: "Ticket inválido",
            });
        }

        const ticket = await prisma.ticket.findUnique({
            where: { id: ticketId },
            select: {
                id: true,
                deletedAt: true,
                status: true,
                resolvedAt: true,
                closedAt: true,
            },
        });

        if (!ticket) {
            return res.status(404).json({
                ok: false,
                message: "Ticket no encontrado",
            });
        }

        if (ticket.deletedAt) {
            return res.json({
                ok: true,
                message: "Ticket ya estaba eliminado",
            });
        }

        await prisma.ticket.update({
            where: { id: ticketId },
            data: {
                deletedAt: new Date(),
                status: "CLOSED",
                resolvedAt: ticket.resolvedAt ?? new Date(),
                closedAt: ticket.closedAt ?? new Date(),
                lastActivityAt: new Date(),
            },
        });

        // El ticket eliminado queda CLOSED: cancelar sus avisos (todos los técnicos).
        try {
            await cancelarRecordatoriosTicket(ticketId);
        } catch (err) {
            console.error(
                "⚠️ Error cancelando recordatorios automáticos al eliminar ticket:",
                err
            );
        }

        return res.json({
            ok: true,
            message: "Ticket eliminado correctamente",
        });
    } catch (error) {
        console.error("[helpdesk] deleteTicket error:", error);
        return res.status(500).json({
            ok: false,
            message: "Error al eliminar ticket",
        });
    }
}

// count tickets mes
export async function getTicketsHomeSummary(req: Request, res: Response) {
    try {
        const fromParam = req.query.from ? String(req.query.from) : null;
        const toParam = req.query.to ? String(req.query.to) : null;

        const from = fromParam ? new Date(`${fromParam}T00:00:00-04:00`) : null;
        const to = toParam ? new Date(`${toParam}T00:00:00-04:00`) : null;

        const dateFilter =
            from || to
                ? {
                    ...(from ? { gte: from } : {}),
                    ...(to ? { lt: to } : {}),
                }
                : undefined;

        /* CLIENTE: solo conteos de su empresa (la elegida con X-Empresa-Id). Internos: todo */
        const usuario = (req as any).user;
        const filtroEmpresa: Prisma.TicketWhereInput =
            usuario?.rol === "CLIENTE" ? { empresaId: Number(usuario.empresaId) } : {};

        const [recibidos, cerrados, resueltos] = await Promise.all([
            prisma.ticket.count({
                where: {
                    deletedAt: null,
                    ...(dateFilter ? { createdAt: dateFilter } : {}),
                    ...filtroEmpresa,
                },
            }),
            prisma.ticket.count({
                where: {
                    deletedAt: null,
                    status: "CLOSED",
                    ...(dateFilter ? { closedAt: dateFilter } : {}),
                    ...filtroEmpresa,
                },
            }),
            prisma.ticket.count({
                where: {
                    deletedAt: null,
                    status: "RESOLVED",
                    ...(dateFilter ? { resolvedAt: dateFilter } : {}),
                    ...filtroEmpresa,
                },
            }),
        ]);

        return res.json({
            ok: true,
            range: {
                from,
                to,
            },
            data: {
                recibidos,
                cerrados,
                resueltos,
            },
        });
    } catch (error) {
        console.error("[helpdesk] getTicketsHomeSummary error:", error);
        return res.status(500).json({
            ok: false,
            message: "Error obteniendo resumen de tickets",
        });
    }
}