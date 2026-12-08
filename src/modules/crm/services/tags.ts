/**
 * Customer tags (Task 8.1). Read through RLS (crm.note.view); written only by
 * set_customer_tags (crm.note.create: tagging is like writing a note),
 * rename_tag (crm.note.update) and delete_tag (crm.note.delete), which audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  sortTags,
  type RenameTagInput,
  type SetCustomerTagsInput,
  type Tag,
  type TagWithCount,
} from "../tags";
import { crmError } from "./errors";

type Client = SupabaseClient<Database>;

/** The business's tags by name, each with how many customers carry it. */
export async function listTags(client: Client, tenantId: string): Promise<TagWithCount[]> {
  const { data, error } = await client
    .from("tags")
    .select("id, name, customer_tags(count)")
    .eq("tenant_id", tenantId)
    .limit(1000);
  if (error) throw crmError(error);
  return sortTags(
    (data ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      customerCount: t.customer_tags[0]?.count ?? 0,
    })),
  );
}

async function getTag(client: Client, tenantId: string, id: string): Promise<Tag> {
  const { data, error } = await client
    .from("tags")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw crmError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Tag not found." });
  return data;
}

/** A customer's tags, by name. */
export async function listCustomerTags(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<Tag[]> {
  const { data, error } = await client
    .from("customer_tags")
    .select("tags(id, name)")
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .limit(100);
  if (error) throw crmError(error);
  return sortTags((data ?? []).flatMap((link) => (link.tags ? [link.tags] : [])));
}

/** Gives the customer exactly these tags, adding new names to the list. */
export async function setCustomerTags(
  client: Client,
  tenantId: string,
  customerId: string,
  input: SetCustomerTagsInput,
): Promise<Tag[]> {
  const { error } = await client.rpc("set_customer_tags", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_tags: input.tags,
  });
  if (error) throw crmError(error);
  return listCustomerTags(client, tenantId, customerId);
}

/** Renames it for every customer who carries it. */
export async function renameTag(
  client: Client,
  tenantId: string,
  id: string,
  input: RenameTagInput,
): Promise<Tag> {
  const { error } = await client.rpc("rename_tag", {
    p_tenant_id: tenantId,
    p_tag_id: id,
    p_name: input.name,
  });
  if (error) throw crmError(error);
  return getTag(client, tenantId, id);
}

/** Takes it off every customer and out of the list. */
export async function deleteTag(client: Client, tenantId: string, id: string): Promise<void> {
  const { error } = await client.rpc("delete_tag", { p_tenant_id: tenantId, p_tag_id: id });
  if (error) throw crmError(error);
}
