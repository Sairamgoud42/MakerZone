/**
 * Support tickets (§8.D, Task 12.1): a business asks MakerZone for help and
 * platform support answers. Client-safe. The database checks every rule again.
 */
import { z } from "zod";

import type { TicketAttachment } from "./attachments";

export const TICKET_CATEGORIES = [
  "billing",
  "technical",
  "account",
  "feature_request",
  "other",
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_STATUSES = [
  "open",
  "pending_internal",
  "pending_customer",
  "resolved",
  "closed",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_SUBJECT_MAX_LENGTH = 200;
export const TICKET_BODY_MAX_LENGTH = 5000;
export const TICKET_RATING_COMMENT_MAX_LENGTH = 1000;
export const TICKET_PAGE_SIZE = 25;

export const TICKET_CATEGORY_LABEL: Record<TicketCategory, string> = {
  billing: "Billing and plans",
  technical: "Something isn't working",
  account: "Account and access",
  feature_request: "A feature request",
  other: "Something else",
};

export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

/** How long support has for a first reply (keep in step with app_private.support_sla). */
export const TICKET_SLA_HOURS: Record<TicketPriority, number> = {
  urgent: 4,
  high: 8,
  normal: 24,
  low: 72,
};

/** What the business sees. */
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: "Open",
  pending_internal: "Waiting on support",
  pending_customer: "Waiting on you",
  resolved: "Resolved",
  closed: "Closed",
};

/** What support sees. */
export const ADMIN_TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: "New",
  pending_internal: "Waiting on us",
  pending_customer: "Waiting on the business",
  resolved: "Resolved",
  closed: "Closed",
};

export const isDone = (status: TicketStatus) => status === "resolved" || status === "closed";

export interface TicketSummary {
  id: string;
  number: number;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  subject: string;
  /** Who opened it, by name. */
  createdBy: string | null;
  createdAt: string;
  lastActivityAt: string;
  slaDueAt: string;
  firstResponseAt: string | null;
  /** Still unanswered after the SLA. */
  overdue: boolean;
  rating: number | null;
}

/** Support's view adds the business and who it is assigned to. */
export interface AdminTicketSummary extends TicketSummary {
  tenantId: string;
  businessName: string;
  assignedTo: string | null;
  assignedToName: string | null;
}

export interface TicketMessage {
  id: string;
  authorType: "member" | "support";
  /** "MakerZone support" for support's replies, to the business. */
  authorName: string | null;
  body: string;
  /** Support's notes, never shown to the business. */
  isInternal: boolean;
  createdAt: string;
}

export type TicketEventKind = "created" | "status" | "priority" | "assigned" | "rated";

export interface TicketEvent {
  event: TicketEventKind;
  from: string | null;
  to: string | null;
  actorType: "member" | "support" | "system";
  createdAt: string;
}

export interface TicketThread {
  resolvedAt: string | null;
  closedAt: string | null;
  ratingComment: string | null;
  ratedAt: string | null;
  messages: TicketMessage[];
  events: TicketEvent[];
  /** Task 12.2. The business never gets support's internal files. */
  attachments: TicketAttachment[];
}

export type TicketDetail = TicketSummary & TicketThread;
export type AdminTicketDetail = AdminTicketSummary & TicketThread;

export interface TicketPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminTicketPage extends TicketPage<AdminTicketSummary> {
  counts: { active: number; overdue: number; unassigned: number };
}

export interface SupportAgent {
  userId: string;
  name: string | null;
  role: "super_admin" | "support_admin";
}

const body = z
  .string({ error: "Write a message." })
  .trim()
  .min(1, { error: "Write a message." })
  .max(TICKET_BODY_MAX_LENGTH, { error: `Use up to ${TICKET_BODY_MAX_LENGTH} characters.` });

/** POST /api/v1/support/tickets */
export const createTicketSchema = z
  .object({
    category: z.enum(TICKET_CATEGORIES, { error: "Choose what it is about." }),
    priority: z
      .enum(TICKET_PRIORITIES, { error: "Choose low, normal, high or urgent." })
      .default("normal"),
    subject: z
      .string({ error: "Write a subject." })
      .trim()
      .min(3, { error: "Use 3 to 200 characters." })
      .max(TICKET_SUBJECT_MAX_LENGTH, { error: "Use 3 to 200 characters." }),
    body,
  })
  .strict();
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

/** PATCH /api/v1/support/tickets/{id}: the business may only close one. */
export const ticketChangesSchema = z
  .object({ status: z.literal("closed", { error: "A ticket can only be closed here." }) })
  .strict();
export type TicketChanges = z.infer<typeof ticketChangesSchema>;

/** POST /api/v1/support/tickets/{id}/comments */
export const ticketReplySchema = z.object({ body }).strict();
export type TicketReplyInput = z.infer<typeof ticketReplySchema>;

/** PUT /api/v1/support/tickets/{id}/rating */
export const ticketRatingSchema = z
  .object({
    rating: z
      .number({ error: "Choose 1 to 5." })
      .int({ error: "Choose 1 to 5." })
      .min(1, { error: "Choose 1 to 5." })
      .max(5, { error: "Choose 1 to 5." }),
    comment: z
      .string({ error: "Write the comment as text." })
      .trim()
      .max(TICKET_RATING_COMMENT_MAX_LENGTH, {
        error: `Use up to ${TICKET_RATING_COMMENT_MAX_LENGTH} characters.`,
      })
      .optional(),
  })
  .strict();
export type TicketRatingInput = z.infer<typeof ticketRatingSchema>;

const page = z.coerce
  .number({ error: "Use a number." })
  .int({ error: "Use a whole number." })
  .min(1, { error: "Pages start at 1." })
  .default(1);

/** GET /api/v1/support/tickets */
export const listTicketsQuerySchema = z.object({
  state: z.enum(["active", "done"], { error: "Use active or done." }).optional(),
  page,
});
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;

/** GET /api/v1/admin/support/tickets */
export const adminListTicketsQuerySchema = z.object({
  state: z.enum(["active", "done", "all"], { error: "Use active, done or all." }).default("active"),
  assigned: z.enum(["me", "none"], { error: "Use me or none." }).optional(),
  tenantId: z.uuid({ error: "Use a business's id." }).optional(),
  q: z
    .string()
    .trim()
    .max(100, { error: "Use up to 100 characters." })
    .optional()
    .transform((v) => (v ? v : undefined)),
  page,
});
export type AdminListTicketsQuery = z.infer<typeof adminListTicketsQuerySchema>;

/** POST /api/v1/admin/support/tickets/{id}/comments */
export const adminTicketReplySchema = z
  .object({
    body,
    internal: z.boolean({ error: "Choose a reply or a note." }).default(false),
    status: z
      .enum(["pending_customer", "pending_internal", "resolved"], {
        error: "Choose where it goes next.",
      })
      .optional(),
  })
  .strict();
export type AdminTicketReplyInput = z.infer<typeof adminTicketReplySchema>;

/** PATCH /api/v1/admin/support/tickets/{id} */
export const adminTicketChangesSchema = z
  .object({
    status: z.enum(TICKET_STATUSES, { error: "Choose a status." }).optional(),
    priority: z
      .enum(TICKET_PRIORITIES, { error: "Choose low, normal, high or urgent." })
      .optional(),
    assignedTo: z.uuid({ error: "Choose a platform admin." }).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type AdminTicketChanges = z.infer<typeof adminTicketChangesSchema>;

/** "#1042" */
export const ticketNumber = (n: number) => `#${n}`;
