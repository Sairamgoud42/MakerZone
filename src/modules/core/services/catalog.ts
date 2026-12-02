/**
 * Service categories and services (FR-CORE-03). Reads go through RLS
 * (core.service.view); writes through the catalogue functions, which check
 * permission and branch scope, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  BranchException,
  CreateServiceInput,
  ListServicesQuery,
  ServiceBranchInput,
  UpdateServiceInput,
} from "../catalog";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });
const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    service_categories_name_length: issue("name", "Enter a name."),
    service_categories_name_key: issue("name", "There is already a category with this name."),
    services_name_length: issue("name", "Enter the service name."),
    services_name_key: issue("name", "This category already has a service with this name."),
    services_description_length: issue("description", "Use up to 1000 characters."),
    services_duration_range: issue("durationMin", "Use 1 to 1440 minutes."),
    services_buffers_range: issue("bufferBeforeMin", "Use 0 to 240 minutes."),
    services_price_range: issue("price", "Enter 0 to 1,00,00,000."),
    services_sac_code_format: issue("sacCode", "Use the 4–8 digit SAC code."),
    service_branches_price_range: issue("branches", "Enter 0 to 1,00,00,000."),
  },
  codes: {
    "22023": (e) => {
      const message = sentence(e.message);
      const path = /category/.test(e.message)
        ? "categoryId"
        : /tax rate/.test(e.message)
          ? "taxRateId"
          : /branch/.test(e.message)
            ? "branches"
            : null;
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [issue(path, message)] } } : {}),
        cause: e,
      });
    },
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "Only people who manage every branch can change the catalogue."
          : /own branches/.test(e.message)
            ? "You can only change your own branches."
            : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const catalogError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

// ── Reads ──────────────────────────────────────────────────────────────────

/** The business currency (ISO 4217) prices are in; INR when unset. */
export async function getBusinessCurrency(client: Client, tenantId: string): Promise<string> {
  const { data, error } = await client
    .from("tenant_settings")
    .select("currency")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw catalogError(error);
  return data?.currency ?? "INR";
}

export interface ServiceCategory {
  id: string;
  name: string;
  sort: number;
}

export async function listServiceCategories(
  client: Client,
  tenantId: string,
): Promise<ServiceCategory[]> {
  const { data, error } = await client
    .from("service_categories")
    .select("id, name, sort")
    .eq("tenant_id", tenantId)
    .order("sort")
    .order("name");
  if (error) throw catalogError(error);
  return data ?? [];
}

export interface Service {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  price: number;
  sacCode: string | null;
  isOnlineBookable: boolean;
  taxRateId: string | null;
  /** null: the business default. */
  priceIncludesTax: boolean | null;
  /** Per-branch exceptions; a branch not listed offers the service at `price`. */
  branches: BranchException[];
  updatedAt: string;
}

const COLUMNS =
  "id, category_id, name, description, duration_min, buffer_before_min, buffer_after_min, price, sac_code, is_online_bookable, tax_rate_id, price_includes_tax, updated_at, service_branches(branch_id, is_offered, price_override)";

interface Row {
  id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  duration_min: number;
  buffer_before_min: number;
  buffer_after_min: number;
  price: number | string;
  sac_code: string | null;
  is_online_bookable: boolean;
  tax_rate_id: string | null;
  price_includes_tax: boolean | null;
  updated_at: string;
  service_branches:
    { branch_id: string; is_offered: boolean; price_override: number | string | null }[] | null;
}

function toService(row: Row): Service {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    description: row.description,
    durationMin: row.duration_min,
    bufferBeforeMin: row.buffer_before_min,
    bufferAfterMin: row.buffer_after_min,
    // numeric arrives as a number or a string depending on the driver.
    price: Number(row.price),
    sacCode: row.sac_code,
    isOnlineBookable: row.is_online_bookable,
    taxRateId: row.tax_rate_id,
    priceIncludesTax: row.price_includes_tax,
    branches: (row.service_branches ?? []).map((b) => ({
      branchId: b.branch_id,
      isOffered: b.is_offered,
      price: b.price_override === null ? null : Number(b.price_override),
    })),
    updatedAt: row.updated_at,
  };
}

/**
 * Services by name; with branchId only those offered there. `q` matches the
 * name (contains, any case).
 */
export async function listServices(
  client: Client,
  tenantId: string,
  query: ListServicesQuery = {},
): Promise<Service[]> {
  let request = client.from("services").select(COLUMNS).eq("tenant_id", tenantId).order("name");
  if (query.q) {
    request = request.ilike("name", `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  const { data, error } = await request.limit(1000);
  if (error) throw catalogError(error);
  const services = ((data ?? []) as unknown as Row[]).map(toService);
  if (!query.branchId) return services;
  return services.filter(
    (s) => !s.branches.some((b) => b.branchId === query.branchId && !b.isOffered),
  );
}

/** NOT_FOUND for a missing, removed or invisible service. */
export async function getService(client: Client, tenantId: string, id: string): Promise<Service> {
  const { data, error } = await client
    .from("services")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw catalogError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Service not found." });
  return toService(data as unknown as Row);
}

// ── Category writes ────────────────────────────────────────────────────────

export async function createServiceCategory(
  client: Client,
  tenantId: string,
  name: string,
): Promise<string> {
  const { data, error } = await client.rpc("create_service_category", {
    p_tenant_id: tenantId,
    p_name: name,
  });
  if (error) throw catalogError(error);
  return data;
}

export async function updateServiceCategory(
  client: Client,
  categoryId: string,
  changes: { name?: string; sort?: number },
): Promise<void> {
  const { error } = await client.rpc("update_service_category", {
    p_category_id: categoryId,
    p_changes: changes,
  });
  if (error) throw catalogError(error);
}

/** Its services become uncategorised. */
export async function deleteServiceCategory(client: Client, categoryId: string): Promise<void> {
  const { error } = await client.rpc("delete_service_category", { p_category_id: categoryId });
  if (error) throw catalogError(error);
}

// ── Service writes ─────────────────────────────────────────────────────────

const toBranches = (branches: ServiceBranchInput[]) =>
  branches.map((b) => ({ branch_id: b.branchId, is_offered: b.isOffered, price: b.price }));

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
function toColumns(input: Partial<UpdateServiceInput>): Record<string, unknown> {
  const columns: Record<string, unknown> = {
    name: input.name,
    category_id: input.categoryId,
    description: input.description,
    duration_min: input.durationMin,
    buffer_before_min: input.bufferBeforeMin,
    buffer_after_min: input.bufferAfterMin,
    price: input.price,
    sac_code: input.sacCode,
    is_online_bookable: input.isOnlineBookable,
    tax_rate_id: input.taxRateId,
    price_includes_tax: input.priceIncludesTax,
    branches: input.branches && toBranches(input.branches),
  };
  return Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined));
}

/** Returns the new service's id. */
export async function createService(
  client: Client,
  tenantId: string,
  input: CreateServiceInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_service", {
    p_tenant_id: tenantId,
    p_data: toColumns(input) as Json,
  });
  if (error) throw catalogError(error);
  return data;
}

export async function updateService(
  client: Client,
  serviceId: string,
  input: UpdateServiceInput,
): Promise<void> {
  const { error } = await client.rpc("update_service", {
    p_service_id: serviceId,
    p_changes: toColumns(input) as Json,
  });
  if (error) throw catalogError(error);
}

export async function deleteService(client: Client, serviceId: string): Promise<void> {
  const { error } = await client.rpc("delete_service", { p_service_id: serviceId });
  if (error) throw catalogError(error);
}
