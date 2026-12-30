/**
 * What the support functions return → the module's types. A shape we don't
 * expect is a bug on our side: INTERNAL, with the cause logged.
 */
import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors";

import { ATTACHMENT_TYPES } from "../attachments";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type AdminTicketDetail,
  type AdminTicketSummary,
  type SupportAgent,
  type TicketDetail,
  type TicketSummary,
  type TicketThread,
} from "../tickets";

export function parse<S extends z.ZodType>(schema: S, data: unknown, what: string): z.output<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error(`${what} returned an unexpected shape`, { cause: parsed.error }),
    });
  }
  return parsed.data;
}

const summaryFields = {
  id: z.string(),
  number: z.number(),
  category: z.enum(TICKET_CATEGORIES),
  priority: z.enum(TICKET_PRIORITIES),
  status: z.enum(TICKET_STATUSES),
  subject: z.string(),
  created_by: z.string().nullable(),
  created_at: z.string(),
  last_activity_at: z.string(),
  sla_due_at: z.string(),
  first_response_at: z.string().nullable(),
  overdue: z.boolean(),
  rating: z.number().nullable(),
};
const adminFields = {
  tenant_id: z.string(),
  business_name: z.string(),
  assigned_to: z.string().nullable(),
  assigned_to_name: z.string().nullable(),
};
const threadFields = {
  resolved_at: z.string().nullable(),
  closed_at: z.string().nullable(),
  rating_comment: z.string().nullable(),
  rated_at: z.string().nullable(),
  messages: z.array(
    z.object({
      id: z.string(),
      author_type: z.enum(["member", "support"]),
      author_name: z.string().nullable(),
      body: z.string(),
      is_internal: z.boolean(),
      created_at: z.string(),
    }),
  ),
  events: z.array(
    z.object({
      event: z.enum(["created", "status", "priority", "assigned", "rated"]),
      from: z.string().nullable(),
      to: z.string().nullable(),
      actor_type: z.enum(["member", "support", "system"]),
      created_at: z.string(),
    }),
  ),
  attachments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      mime: z.enum(ATTACHMENT_TYPES),
      size_bytes: z.number(),
      author_type: z.enum(["member", "support"]),
      author_name: z.string().nullable(),
      is_internal: z.boolean(),
      created_at: z.string(),
    }),
  ),
};

type Summary = z.infer<z.ZodObject<typeof summaryFields>>;
type Admin = z.infer<z.ZodObject<typeof adminFields>>;
type Thread = z.infer<z.ZodObject<typeof threadFields>>;

const toSummary = (t: Summary): TicketSummary => ({
  id: t.id,
  number: t.number,
  category: t.category,
  priority: t.priority,
  status: t.status,
  subject: t.subject,
  createdBy: t.created_by,
  createdAt: t.created_at,
  lastActivityAt: t.last_activity_at,
  slaDueAt: t.sla_due_at,
  firstResponseAt: t.first_response_at,
  overdue: t.overdue,
  rating: t.rating,
});
const toAdmin = (t: Summary & Admin): AdminTicketSummary => ({
  ...toSummary(t),
  tenantId: t.tenant_id,
  businessName: t.business_name,
  assignedTo: t.assigned_to,
  assignedToName: t.assigned_to_name,
});
const toThread = (t: Thread): TicketThread => ({
  resolvedAt: t.resolved_at,
  closedAt: t.closed_at,
  ratingComment: t.rating_comment,
  ratedAt: t.rated_at,
  messages: t.messages.map((m) => ({
    id: m.id,
    authorType: m.author_type,
    authorName: m.author_name,
    body: m.body,
    isInternal: m.is_internal,
    createdAt: m.created_at,
  })),
  events: t.events.map((e) => ({
    event: e.event,
    from: e.from,
    to: e.to,
    actorType: e.actor_type,
    createdAt: e.created_at,
  })),
  attachments: t.attachments.map((a) => ({
    id: a.id,
    name: a.name,
    mime: a.mime,
    sizeBytes: a.size_bytes,
    authorType: a.author_type,
    authorName: a.author_name,
    isInternal: a.is_internal,
    createdAt: a.created_at,
  })),
});

export const ticketSummarySchema = z.object(summaryFields).transform(toSummary);
export const adminTicketSummarySchema = z
  .object({ ...summaryFields, ...adminFields })
  .transform(toAdmin);
export const ticketDetailSchema = z
  .object({ ...summaryFields, ...threadFields })
  .transform((t): TicketDetail => ({ ...toSummary(t), ...toThread(t) }));
export const adminTicketDetailSchema = z
  .object({ ...summaryFields, ...adminFields, ...threadFields })
  .transform((t): AdminTicketDetail => ({ ...toAdmin(t), ...toThread(t) }));

export const ticketListSchema = z.object({
  items: z.array(ticketSummarySchema),
  total: z.number(),
});
export const adminTicketListSchema = z.object({
  items: z.array(adminTicketSummarySchema),
  total: z.number(),
  counts: z.object({ active: z.number(), overdue: z.number(), unassigned: z.number() }),
});

export const supportAgentsSchema = z.array(
  z
    .object({
      user_id: z.string(),
      name: z.string().nullable(),
      role: z.enum(["super_admin", "support_admin"]),
    })
    .transform((a): SupportAgent => ({ userId: a.user_id, name: a.name, role: a.role })),
);
