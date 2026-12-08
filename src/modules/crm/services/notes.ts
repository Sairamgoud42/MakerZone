/**
 * Customer notes (Task 8.1). Read through RLS (crm.note.view); written only by
 * create_customer_note / update_customer_note / delete_customer_note, which
 * check crm.note.create / update / delete and audit (without the text).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { sortNotes, type CreateNoteInput, type CustomerNote, type UpdateNoteInput } from "../notes";
import { crmError } from "./errors";

type Client = SupabaseClient<Database>;

const COLUMNS = "id, body, is_pinned, author_name, created_at, updated_at";

type Row = Pick<
  Database["public"]["Tables"]["customer_notes"]["Row"],
  "id" | "body" | "is_pinned" | "author_name" | "created_at" | "updated_at"
>;

const toNote = (row: Row): CustomerNote => ({
  id: row.id,
  body: row.body,
  isPinned: row.is_pinned,
  authorName: row.author_name,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Pinned first, then newest first (at most 500). */
export async function listCustomerNotes(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<CustomerNote[]> {
  const { data, error } = await client
    .from("customer_notes")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .order("is_pinned", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw crmError(error);
  return sortNotes((data ?? []).map(toNote));
}

async function getNote(
  client: Client,
  tenantId: string,
  customerId: string,
  id: string,
): Promise<CustomerNote> {
  const { data, error } = await client
    .from("customer_notes")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw crmError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Note not found." });
  return toNote(data);
}

export async function createCustomerNote(
  client: Client,
  tenantId: string,
  customerId: string,
  input: CreateNoteInput,
): Promise<CustomerNote> {
  const { data: id, error } = await client.rpc("create_customer_note", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_note: { body: input.body, is_pinned: input.isPinned },
  });
  if (error) throw crmError(error);
  return getNote(client, tenantId, customerId, id);
}

/** Changes the text, the pin, or both. */
export async function updateCustomerNote(
  client: Client,
  tenantId: string,
  customerId: string,
  id: string,
  input: UpdateNoteInput,
): Promise<CustomerNote> {
  const changes = Object.fromEntries(
    Object.entries({ body: input.body, is_pinned: input.isPinned }).filter(
      ([, value]) => value !== undefined,
    ),
  );
  const { error } = await client.rpc("update_customer_note", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_note_id: id,
    p_changes: changes,
  });
  if (error) throw crmError(error);
  return getNote(client, tenantId, customerId, id);
}

/** Soft delete: it stays in the database, out of sight. */
export async function deleteCustomerNote(
  client: Client,
  tenantId: string,
  customerId: string,
  id: string,
): Promise<void> {
  const { error } = await client.rpc("delete_customer_note", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_note_id: id,
  });
  if (error) throw crmError(error);
}
