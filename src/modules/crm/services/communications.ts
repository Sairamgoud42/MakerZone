/**
 * Contact / communication history (Task 11.6): customer_communications (with
 * core.customer.view and crm.note.view), log_customer_contact
 * (crm.note.create) and delete_customer_contact (its author, or
 * crm.note.delete). The database checks and audits.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  CALL_OUTCOMES,
  CONTACT_CHANNELS,
  CONTACT_DIRECTIONS,
  MESSAGE_STATUSES,
  type CommunicationItem,
  type CommunicationsQuery,
  type CustomerCommunications,
  type LogContactInput,
} from "../communications";
import { crmError } from "./errors";

type Client = SupabaseClient<Database>;

const unexpected = (what: string, cause: unknown) =>
  new AppError("INTERNAL", { cause: new Error(`${what} returned an unexpected shape`, { cause }) });

const itemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("message"),
    id: z.string(),
    at: z.string(),
    channel: z.enum(["email", "sms", "whatsapp"]),
    event_key: z.string(),
    status: z.enum(MESSAGE_STATUSES),
    to: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("contact"),
    id: z.string(),
    at: z.string(),
    channel: z.enum(CONTACT_CHANNELS),
    direction: z.enum(CONTACT_DIRECTIONS),
    outcome: z.enum(CALL_OUTCOMES).nullable(),
    note: z.string().nullable(),
    by: z.string().nullable(),
    mine: z.boolean(),
  }),
]);

const pageSchema = z.object({
  items: z.array(itemSchema),
  next: z.object({ at: z.string(), id: z.string() }).nullable(),
});

function toItem(item: z.infer<typeof itemSchema>): CommunicationItem {
  if (item.kind === "message") {
    const { event_key: eventKey, ...rest } = item;
    return { ...rest, eventKey };
  }
  return item;
}

/** Latest first, a page at a time; `next` says where the page before starts. */
export async function getCustomerCommunications(
  client: Client,
  tenantId: string,
  customerId: string,
  query: Partial<CommunicationsQuery> = {},
): Promise<CustomerCommunications> {
  const { data, error } = await client.rpc("customer_communications", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_before_at: query.before,
    p_before_id: query.beforeId,
    p_limit: query.limit,
  });
  if (error) throw crmError(error);
  const parsed = pageSchema.safeParse(data);
  if (!parsed.success) throw unexpected("customer_communications", parsed.error);
  return {
    data: parsed.data.items.map(toItem),
    next: parsed.data.next && { before: parsed.data.next.at, beforeId: parsed.data.next.id },
  };
}

/** Logs a call or other contact with the customer; its id. */
export async function logCustomerContact(
  client: Client,
  tenantId: string,
  customerId: string,
  { contactedAt, ...fields }: LogContactInput,
): Promise<string> {
  const { data, error } = await client.rpc("log_customer_contact", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_contact: { ...fields, ...(contactedAt === undefined ? {} : { contacted_at: contactedAt }) },
  });
  if (error) throw crmError(error);
  return data;
}

/** Removes a logged contact: the caller's own, or anyone's with crm.note.delete. */
export async function deleteCustomerContact(
  client: Client,
  tenantId: string,
  customerId: string,
  contactId: string,
): Promise<void> {
  const { error } = await client.rpc("delete_customer_contact", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_contact_id: contactId,
  });
  if (error) throw crmError(error);
}
