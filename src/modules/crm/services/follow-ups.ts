/**
 * Follow-ups (Task 11.5). Read through list_follow_ups (crm.note.view);
 * written only by create_follow_up and update_follow_up, which check who may,
 * keep the reminder right and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { DatabaseError } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import {
  FOLLOW_UP_STATUSES,
  listFollowUpsQuerySchema,
  type CreateFollowUpInput,
  type FollowUpAssignee,
  type FollowUpPage,
  type ListFollowUpsQuery,
  type UpdateFollowUpInput,
} from "../follow-ups";
import { crmError, sentence } from "./errors";

type Client = SupabaseClient<Database>;

const FIELDS: Record<string, string> = {
  note: "note",
  due_at: "dueAt",
  assigned_to: "assignedTo",
  status: "status",
};

/** "due_at: choose…" → the field, and the rest as a sentence. */
function followUpError(error: DatabaseError): AppError {
  const [, field, text] = /^(?:([a-z_]+): )?(.*)$/.exec(error.message) ?? [];
  const path = field ? FIELDS[field] : undefined;
  if (error.code !== "22023" || !path) return crmError(error);
  const message = sentence(text);
  return new AppError("VALIDATION_FAILED", {
    message,
    details: { issues: [{ path, message }] },
    cause: error,
  });
}

const unexpected = (name: string) =>
  new AppError("INTERNAL", { cause: new Error(`${name} returned an unexpected shape`) });

const pageSchema = z.object({
  total: z.number(),
  overdue: z.number(),
  items: z.array(
    z
      .object({
        id: z.string(),
        customer_id: z.string(),
        customer_name: z.string(),
        customer_phone: z.string().nullable(),
        assigned_to: z.string(),
        assignee_name: z.string(),
        due_at: z.string(),
        note: z.string(),
        status: z.enum(FOLLOW_UP_STATUSES),
        closed_at: z.string().nullable(),
        may_change: z.boolean(),
      })
      .transform((f) => ({
        id: f.id,
        customerId: f.customer_id,
        customerName: f.customer_name,
        customerPhone: f.customer_phone,
        assignedTo: f.assigned_to,
        assigneeName: f.assignee_name,
        dueAt: f.due_at,
        note: f.note,
        status: f.status,
        closedAt: f.closed_at,
        mayChange: f.may_change,
      })),
  ),
});

/** Open ones soonest first, or closed ones last closed first. */
export async function listFollowUps(
  client: Client,
  tenantId: string,
  query: ListFollowUpsQuery = {},
): Promise<FollowUpPage> {
  const { state, customerId, assignedTo, page, pageSize } = listFollowUpsQuerySchema.parse(query);
  const { data, error } = await client.rpc("list_follow_ups", {
    p_tenant_id: tenantId,
    p_open: state === "open",
    p_customer_id: customerId,
    p_assigned_to: assignedTo,
    p_limit: pageSize,
    p_offset: (page - 1) * pageSize,
  });
  if (error) throw followUpError(error);
  const parsed = pageSchema.safeParse(data);
  if (!parsed.success) throw unexpected("list_follow_ups");
  return { ...parsed.data, page, pageSize };
}

const assigneesSchema = z.array(z.object({ id: z.string(), name: z.string() }));

/** Who a follow-up can be for: active members who can see them, by name. */
export async function listFollowUpAssignees(
  client: Client,
  tenantId: string,
): Promise<FollowUpAssignee[]> {
  const { data, error } = await client.rpc("list_follow_up_assignees", { p_tenant_id: tenantId });
  if (error) throw followUpError(error);
  const parsed = assigneesSchema.safeParse(data);
  if (!parsed.success) throw unexpected("list_follow_up_assignees");
  return parsed.data;
}

const toColumns = (input: UpdateFollowUpInput) =>
  Object.fromEntries(
    Object.entries({
      note: input.note,
      due_at: input.dueAt,
      assigned_to: input.assignedTo,
      status: input.status,
    }).filter(([, v]) => v !== undefined),
  ) as Json;

/** Returns its id. */
export async function createFollowUp(
  client: Client,
  tenantId: string,
  { customerId, ...fields }: CreateFollowUpInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_follow_up", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_data: toColumns(fields),
  });
  if (error) throw followUpError(error);
  return data;
}

export async function updateFollowUp(
  client: Client,
  tenantId: string,
  id: string,
  input: UpdateFollowUpInput,
): Promise<void> {
  const { error } = await client.rpc("update_follow_up", {
    p_tenant_id: tenantId,
    p_follow_up_id: id,
    p_changes: toColumns(input),
  });
  if (error) throw followUpError(error);
}
