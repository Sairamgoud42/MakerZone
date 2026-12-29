/**
 * Follow-ups (FR-CRM-07, Task 11.5): something to do about a customer, by
 * whom and when, with an in-app reminder at that time. Client-safe. The
 * database checks every rule again.
 */
import { z } from "zod";

export const FOLLOW_UP_NOTE_MAX_LENGTH = 500;
export const FOLLOW_UP_PAGE_SIZE = 25;

export const FOLLOW_UP_STATUSES = ["open", "done", "cancelled"] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export interface FollowUp {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  /** The team member (membership id) who is to do it. */
  assignedTo: string;
  assigneeName: string;
  dueAt: string;
  note: string;
  status: FollowUpStatus;
  closedAt: string | null;
  /** The caller may change it: theirs, added by them, or crm.note.update. */
  mayChange: boolean;
}

export interface FollowUpPage {
  items: FollowUp[];
  total: number;
  /** Open ones past due, for the same customer and person. */
  overdue: number;
  page: number;
  pageSize: number;
}

export interface FollowUpAssignee {
  id: string;
  name: string;
}

const fields = {
  note: z
    .string({ error: "Say what to do." })
    .trim()
    .min(1, { error: "Say what to do." })
    .max(FOLLOW_UP_NOTE_MAX_LENGTH, {
      error: `Use up to ${FOLLOW_UP_NOTE_MAX_LENGTH} characters.`,
    }),
  dueAt: z.iso.datetime({ offset: true, error: "Choose a date and time." }),
  assignedTo: z.uuid({ error: "Choose who does it." }),
};

/** POST /api/v1/follow-ups; no assignedTo: the caller. */
export const createFollowUpSchema = z
  .object({
    customerId: z.uuid({ error: "Choose a customer." }),
    note: fields.note,
    dueAt: fields.dueAt,
    assignedTo: fields.assignedTo.optional(),
  })
  .strict();
export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;

/** PATCH /api/v1/follow-ups/{id}. A closed one is opened again before it is edited. */
export const updateFollowUpSchema = z
  .object({
    note: fields.note.optional(),
    dueAt: fields.dueAt.optional(),
    assignedTo: fields.assignedTo.optional(),
    status: z.enum(FOLLOW_UP_STATUSES, { error: "Choose open, done or cancelled." }).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateFollowUpInput = z.infer<typeof updateFollowUpSchema>;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** GET /api/v1/follow-ups?state=&customerId=&assignedTo=&page= */
export const listFollowUpsQuerySchema = z.object({
  state: z.enum(["open", "closed"], { error: "Use open or closed." }).default("open"),
  customerId: z.preprocess(blankToUndefined, z.uuid().optional()),
  assignedTo: z.preprocess(blankToUndefined, z.uuid().optional()),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(FOLLOW_UP_PAGE_SIZE),
});
export type ListFollowUpsQuery = z.input<typeof listFollowUpsQuerySchema>;
