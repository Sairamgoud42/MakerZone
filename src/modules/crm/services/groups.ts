/**
 * Customer groups (Task 11.5). Read through RLS (crm.note.view); written only
 * by create_customer_group and change_customer_group_members (crm.note.create),
 * rename_customer_group (.update) and delete_customer_group (.delete), which
 * audit. Who is in a group: searchCustomers with groupId.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type {
  CustomerGroup,
  CustomerGroupInput,
  CustomerGroupWithCount,
  GroupMembersInput,
} from "../groups";
import { sortTags as byName } from "../tags";
import { crmError } from "./errors";

type Client = SupabaseClient<Database>;

export async function listCustomerGroups(
  client: Client,
  tenantId: string,
): Promise<CustomerGroupWithCount[]> {
  const { data, error } = await client
    .from("customer_groups")
    .select("id, name, customer_group_members(count)")
    .eq("tenant_id", tenantId)
    .limit(200);
  if (error) throw crmError(error);
  return byName(
    (data ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      customerCount: g.customer_group_members[0]?.count ?? 0,
    })),
  );
}

export async function getCustomerGroup(
  client: Client,
  tenantId: string,
  id: string,
): Promise<CustomerGroup> {
  const { data, error } = await client
    .from("customer_groups")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw crmError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Group not found." });
  return data;
}

/** The groups a customer is in, by name. */
export async function listGroupsOfCustomer(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<CustomerGroup[]> {
  const { data, error } = await client
    .from("customer_group_members")
    .select("customer_groups(id, name)")
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .limit(200);
  if (error) throw crmError(error);
  return byName((data ?? []).flatMap((m) => (m.customer_groups ? [m.customer_groups] : [])));
}

export async function createCustomerGroup(
  client: Client,
  tenantId: string,
  input: CustomerGroupInput,
): Promise<CustomerGroup> {
  const { data, error } = await client.rpc("create_customer_group", {
    p_tenant_id: tenantId,
    p_name: input.name,
  });
  if (error) throw crmError(error);
  return getCustomerGroup(client, tenantId, data);
}

export async function renameCustomerGroup(
  client: Client,
  tenantId: string,
  id: string,
  input: CustomerGroupInput,
): Promise<CustomerGroup> {
  const { error } = await client.rpc("rename_customer_group", {
    p_tenant_id: tenantId,
    p_group_id: id,
    p_name: input.name,
  });
  if (error) throw crmError(error);
  return getCustomerGroup(client, tenantId, id);
}

/** The customers stay. */
export async function deleteCustomerGroup(
  client: Client,
  tenantId: string,
  id: string,
): Promise<void> {
  const { error } = await client.rpc("delete_customer_group", {
    p_tenant_id: tenantId,
    p_group_id: id,
  });
  if (error) throw crmError(error);
}

/** Returns how many customers are in it now. */
export async function changeGroupMembers(
  client: Client,
  tenantId: string,
  id: string,
  input: GroupMembersInput,
): Promise<number> {
  const { data, error } = await client.rpc("change_customer_group_members", {
    p_tenant_id: tenantId,
    p_group_id: id,
    p_add: input.add,
    p_remove: input.remove,
  });
  if (error) throw crmError(error);
  return data;
}
