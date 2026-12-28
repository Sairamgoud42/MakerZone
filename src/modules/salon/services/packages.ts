/**
 * Packages (Task 11.1). Read through RLS (core.service.view); written only by
 * create_package / update_package / delete_package, which check
 * core.service.create / update / delete with all branches and the Salon
 * module, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type { ListPackagesQuery, Package, PackageInput, UpdatePackageInput } from "../packages";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    packages_name_key: { path: "name", message: "There is already a package with this name." },
  },
  codes: {
    // "price: enter a price…" → the field, and the rest as a sentence.
    "22023": (e) => {
      const [, path, text] = /^(?:(name|description|price|items): )?(.*)$/.exec(e.message)!;
      const message = sentence(text);
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [{ path, message }] } } : {}),
        cause: e,
      });
    },
    P0002: (e) => new AppError("NOT_FOUND", { message: "Package not found.", cause: e }),
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "Only people who manage every branch can change packages."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const packageError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const COLUMNS =
  "id, name, description, price, price_includes_tax, is_active, package_items(service_id, position, qty)";

interface Row {
  id: string;
  name: string;
  description: string | null;
  price: number | string;
  price_includes_tax: boolean | null;
  is_active: boolean;
  package_items: { service_id: string; position: number; qty: number }[] | null;
}

function toPackage(row: Row): Package {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    // numeric arrives as a number or a string depending on the driver.
    price: Number(row.price),
    priceIncludesTax: row.price_includes_tax,
    isActive: row.is_active,
    items: [...(row.package_items ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((i) => ({ serviceId: i.service_id, qty: i.qty })),
  };
}

/** By name; on sale only unless includeInactive. */
export async function listPackages(
  client: Client,
  tenantId: string,
  query: ListPackagesQuery = {},
): Promise<Package[]> {
  let request = client.from("packages").select(COLUMNS).eq("tenant_id", tenantId);
  if (!query.includeInactive) request = request.eq("is_active", true);
  const { data, error } = await request.order("name").limit(200);
  if (error) throw packageError(error);
  return ((data ?? []) as unknown as Row[]).map(toPackage);
}

/** NOT_FOUND for a missing, removed or invisible package. */
export async function getPackage(client: Client, tenantId: string, id: string): Promise<Package> {
  const { data, error } = await client
    .from("packages")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw packageError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Package not found." });
  return toPackage(data as unknown as Row);
}

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
function toColumns(input: UpdatePackageInput): Json {
  const columns = {
    name: input.name,
    description: input.description,
    price: input.price,
    price_includes_tax: input.priceIncludesTax,
    is_active: input.isActive,
    items: input.items?.map((i) => ({ service_id: i.serviceId, qty: i.qty })),
  };
  return Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined)) as Json;
}

export async function createPackage(
  client: Client,
  tenantId: string,
  input: PackageInput,
): Promise<Package> {
  const { data: id, error } = await client.rpc("create_package", {
    p_tenant_id: tenantId,
    p_data: toColumns(input),
  });
  if (error) throw packageError(error);
  return getPackage(client, tenantId, id);
}

/** Changes only the fields given; items replaces the whole list. */
export async function updatePackage(
  client: Client,
  tenantId: string,
  id: string,
  input: UpdatePackageInput,
): Promise<Package> {
  await getPackage(client, tenantId, id);
  const { error } = await client.rpc("update_package", {
    p_package_id: id,
    p_changes: toColumns(input),
  });
  if (error) throw packageError(error);
  return getPackage(client, tenantId, id);
}

/** Soft: bills it was sold on keep pointing at it. */
export async function deletePackage(client: Client, tenantId: string, id: string): Promise<void> {
  await getPackage(client, tenantId, id);
  const { error } = await client.rpc("delete_package", { p_package_id: id });
  if (error) throw packageError(error);
}
