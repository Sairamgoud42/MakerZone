/**
 * Resources (Task 7.3). Read through RLS (every member of the business);
 * written only by create_resource / update_resource / delete_resource, which
 * check appointments.booking_policy.manage in the resource's branch, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type {
  ListResourcesQuery,
  Resource,
  ResourceInput,
  ResourceType,
  UpdateResourceInput,
} from "../resources";
import { appointmentsError } from "./errors";

type Client = SupabaseClient<Database>;

const resourceError = (error: Parameters<typeof appointmentsError>[0]) =>
  appointmentsError(error, {
    fields: {
      resources_name_key: {
        path: "name",
        message: "There's already one with that name at this branch.",
      },
    },
  });

const COLUMNS = "id, branch_id, name, resource_type, is_active";

type Row = Pick<
  Database["public"]["Tables"]["resources"]["Row"],
  "id" | "branch_id" | "name" | "resource_type" | "is_active"
>;

/** The rows with their services (one query for all of them). */
async function withServices(client: Client, tenantId: string, rows: Row[]): Promise<Resource[]> {
  if (rows.length === 0) return [];
  const { data, error } = await client
    .from("service_resources")
    .select("resource_id, service_id")
    .eq("tenant_id", tenantId)
    .in(
      "resource_id",
      rows.map((r) => r.id),
    );
  if (error) throw resourceError(error);
  const services = new Map<string, string[]>();
  for (const link of data ?? []) {
    services.set(link.resource_id, [...(services.get(link.resource_id) ?? []), link.service_id]);
  }
  return rows.map((r) => ({
    id: r.id,
    branchId: r.branch_id,
    name: r.name,
    type: r.resource_type as ResourceType,
    isActive: r.is_active,
    serviceIds: (services.get(r.id) ?? []).sort(),
  }));
}

/** By branch and name; in use only unless includeInactive. */
export async function listResources(
  client: Client,
  tenantId: string,
  query: ListResourcesQuery = {},
): Promise<Resource[]> {
  let request = client
    .from("resources")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .is("deleted_at", null);
  if (query.branchId) request = request.eq("branch_id", query.branchId);
  if (!query.includeInactive) request = request.eq("is_active", true);
  const { data, error } = await request.order("branch_id").order("name").limit(1000);
  if (error) throw resourceError(error);
  return withServices(client, tenantId, data ?? []);
}

export async function getResource(client: Client, tenantId: string, id: string): Promise<Resource> {
  const { data, error } = await client
    .from("resources")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw resourceError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Resource not found." });
  const [resource] = await withServices(client, tenantId, [data]);
  return resource;
}

export async function createResource(
  client: Client,
  tenantId: string,
  input: ResourceInput,
): Promise<Resource> {
  const { data: id, error } = await client.rpc("create_resource", {
    p_tenant_id: tenantId,
    p_resource: {
      branch_id: input.branchId,
      name: input.name,
      resource_type: input.type,
      is_active: input.isActive,
      service_ids: input.serviceIds,
    },
  });
  if (error) throw resourceError(error);
  return getResource(client, tenantId, id);
}

/** Changes only the fields given; serviceIds replaces the whole list. */
export async function updateResource(
  client: Client,
  tenantId: string,
  id: string,
  input: UpdateResourceInput,
): Promise<Resource> {
  const changes = Object.fromEntries(
    Object.entries({
      name: input.name,
      resource_type: input.type,
      is_active: input.isActive,
      service_ids: input.serviceIds,
    }).filter(([, value]) => value !== undefined),
  );
  await getResource(client, tenantId, id);
  const { error } = await client.rpc("update_resource", { p_resource_id: id, p_changes: changes });
  if (error) throw resourceError(error);
  return getResource(client, tenantId, id);
}

/** Soft delete: appointments that used it keep pointing at it. */
export async function deleteResource(client: Client, tenantId: string, id: string): Promise<void> {
  await getResource(client, tenantId, id);
  const { error } = await client.rpc("delete_resource", { p_resource_id: id });
  if (error) throw resourceError(error);
}
