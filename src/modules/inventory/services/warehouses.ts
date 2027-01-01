/**
 * Warehouses (FR-INV-02): where stock is kept, each in a branch, one per
 * branch its default. And the negative-stock rule (FR-INV-13). Reads go
 * through RLS (inventory.warehouse.view, the caller's branches). Writes go
 * through the warehouse functions, which check the permission for the
 * warehouse's branch and the Inventory module, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type { CreateWarehouseInput, InventorySettingsInput, UpdateWarehouseInput } from "../stock";
import { inventoryError } from "./errors";

type Client = SupabaseClient<Database>;

export interface Warehouse {
  id: string;
  branchId: string;
  /** null when the branch isn't visible (never expected). */
  branchName: string | null;
  name: string;
  code: string;
  isDefault: boolean;
}

const COLUMNS = "id, branch_id, name, code, is_default, tenant_branches(name)";

interface WarehouseRow {
  id: string;
  branch_id: string;
  name: string;
  code: string;
  is_default: boolean;
  tenant_branches: { name: string } | null;
}

const toWarehouse = (r: WarehouseRow): Warehouse => ({
  id: r.id,
  branchId: r.branch_id,
  branchName: r.tenant_branches?.name ?? null,
  name: r.name,
  code: r.code,
  isDefault: r.is_default,
});

/** By branch name, each branch's default first, then by name. */
export async function listWarehouses(client: Client, tenantId: string): Promise<Warehouse[]> {
  const { data, error } = await client
    .from("warehouses")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .order("name")
    .limit(500);
  if (error) throw inventoryError(error);
  return ((data ?? []) as unknown as WarehouseRow[])
    .map(toWarehouse)
    .sort(
      (a, b) =>
        (a.branchName ?? "").localeCompare(b.branchName ?? "") ||
        Number(b.isDefault) - Number(a.isDefault) ||
        a.name.localeCompare(b.name),
    );
}

/** NOT_FOUND for a missing, removed or invisible warehouse. */
export async function getWarehouse(
  client: Client,
  tenantId: string,
  id: string,
): Promise<Warehouse> {
  const { data, error } = await client
    .from("warehouses")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw inventoryError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Warehouse not found." });
  return toWarehouse(data as unknown as WarehouseRow);
}

export async function createWarehouse(
  client: Client,
  tenantId: string,
  input: CreateWarehouseInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_warehouse", {
    p_tenant_id: tenantId,
    p_data: {
      branch_id: input.branchId,
      name: input.name,
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.isDefault !== undefined ? { is_default: input.isDefault } : {}),
    },
  });
  if (error) throw inventoryError(error);
  return data;
}

export async function updateWarehouse(
  client: Client,
  id: string,
  input: UpdateWarehouseInput,
): Promise<void> {
  const { error } = await client.rpc("update_warehouse", {
    p_warehouse_id: id,
    p_changes: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.isDefault !== undefined ? { is_default: input.isDefault } : {}),
    },
  });
  if (error) throw inventoryError(error);
}

/** Only an empty warehouse goes (CONFLICT otherwise); the default only as the branch's last. */
export async function deleteWarehouse(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("delete_warehouse", { p_warehouse_id: id });
  if (error) throw inventoryError(error);
}

// ── Settings ───────────────────────────────────────────────────────────────

export interface InventorySettings {
  /** Whether stock may go below zero. */
  allowNegativeStock: boolean;
}

export async function getInventorySettings(
  client: Client,
  tenantId: string,
): Promise<InventorySettings> {
  const { data, error } = await client
    .from("tenant_settings")
    .select("allow_negative_stock")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw inventoryError(error);
  return { allowNegativeStock: data?.allow_negative_stock ?? false };
}

export async function updateInventorySettings(
  client: Client,
  tenantId: string,
  input: InventorySettingsInput,
): Promise<void> {
  const { error } = await client.rpc("update_inventory_settings", {
    p_tenant_id: tenantId,
    p_changes: { allow_negative_stock: input.allowNegativeStock },
  });
  if (error) throw inventoryError(error);
}
