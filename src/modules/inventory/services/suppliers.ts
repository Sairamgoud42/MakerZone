/**
 * Suppliers (FR-INV-05): who the business buys from. Reads go through RLS
 * (inventory.purchase_order.view). Writes go through create_supplier /
 * update_supplier / delete_supplier, which check the permission and the
 * Inventory module, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database, Json } from "@/types/database";

import type { CreateSupplierInput, ListSuppliersQuery, UpdateSupplierInput } from "../suppliers";
import { inventoryError } from "./errors";

type Client = SupabaseClient<Database>;

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactPerson: string | null;
  /** E.164. */
  phone: string | null;
  email: string | null;
  gstin: string | null;
  /** The GST state (2 digits). */
  stateCode: string | null;
  address: Record<string, string>;
  /** Days to pay a bill; null: not agreed. */
  paymentTermsDays: number | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPage {
  items: Supplier[];
  total: number;
  page: number;
  pageSize: number;
}

const COLUMNS =
  "id, code, name, contact_person, phone_e164, email, gstin, state_code, address, payment_terms_days, notes, is_active, created_at, updated_at";

type SupplierRow = Pick<
  Database["public"]["Tables"]["suppliers"]["Row"],
  | "id"
  | "code"
  | "name"
  | "contact_person"
  | "phone_e164"
  | "email"
  | "gstin"
  | "state_code"
  | "address"
  | "payment_terms_days"
  | "notes"
  | "is_active"
  | "created_at"
  | "updated_at"
>;

const toSupplier = (r: SupplierRow): Supplier => ({
  id: r.id,
  code: r.code,
  name: r.name,
  contactPerson: r.contact_person,
  phone: r.phone_e164,
  email: r.email,
  gstin: r.gstin,
  stateCode: r.state_code,
  address: (r.address ?? {}) as Record<string, string>,
  paymentTermsDays: r.payment_terms_days,
  notes: r.notes,
  isActive: r.is_active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** A value for a PostgREST or() filter, quoted so commas and brackets are kept. */
const quoted = (value: string) => `"${value.replace(/["\\]/g, (c) => `\\${c}`)}"`;
/** "%text%" for ilike, with the wildcards in the text escaped. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** By name; q matches name, code, contact person, email, GSTIN or 3+ phone digits. */
export async function listSuppliers(
  client: Client,
  tenantId: string,
  query: ListSuppliersQuery,
): Promise<SupplierPage> {
  const from = (query.page - 1) * query.pageSize;
  let request = client
    .from("suppliers")
    .select(COLUMNS, { count: "exact" })
    .eq("tenant_id", tenantId);
  if (query.status !== "all") request = request.eq("is_active", query.status === "active");
  if (query.q) {
    const pattern = quoted(contains(query.q));
    const digits = query.q.replace(/\D/g, "");
    request = request.or(
      [
        `name.ilike.${pattern}`,
        `code.ilike.${pattern}`,
        `contact_person.ilike.${pattern}`,
        `email.ilike.${pattern}`,
        `gstin.ilike.${pattern}`,
        ...(digits.length >= 3 ? [`phone_e164.like.${quoted(`%${digits}%`)}`] : []),
      ].join(","),
    );
  }
  const { data, error, count } = await request
    .order("name")
    .order("id")
    .range(from, from + query.pageSize - 1);
  if (error) throw inventoryError(error);
  return {
    items: (data ?? []).map(toSupplier),
    total: count ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** NOT_FOUND for a missing, removed or invisible supplier. */
export async function getSupplier(client: Client, tenantId: string, id: string): Promise<Supplier> {
  const { data, error } = await client
    .from("suppliers")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw inventoryError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Supplier not found." });
  return toSupplier(data);
}

/** The keys given, as the database names them (undefined: unchanged). */
function supplierFields(input: CreateSupplierInput | UpdateSupplierInput): Record<string, Json> {
  const map: [string, unknown][] = [
    ["name", input.name],
    ["code", input.code],
    ["contact_person", input.contactPerson],
    ["phone_e164", input.phone],
    ["email", input.email],
    ["gstin", input.gstin],
    ["state_code", input.stateCode],
    ["address", input.address],
    ["payment_terms_days", input.paymentTermsDays],
    ["notes", input.notes],
    ["is_active", input.isActive],
  ];
  return Object.fromEntries(map.filter(([, v]) => v !== undefined)) as Record<string, Json>;
}

export async function createSupplier(
  client: Client,
  tenantId: string,
  input: CreateSupplierInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_supplier", {
    p_tenant_id: tenantId,
    p_data: supplierFields(input),
  });
  if (error) throw inventoryError(error);
  return data;
}

export async function updateSupplier(
  client: Client,
  id: string,
  input: UpdateSupplierInput,
): Promise<void> {
  const { error } = await client.rpc("update_supplier", {
    p_supplier_id: id,
    p_changes: supplierFields(input),
  });
  if (error) throw inventoryError(error);
}

/** Soft delete: its name, code and GSTIN are free again. */
export async function deleteSupplier(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("delete_supplier", { p_supplier_id: id });
  if (error) throw inventoryError(error);
}
