"use server";

// Warehouses and the stock rules from the workspace pages (FR-INV-02,
// FR-INV-13). Same guards and services as /api/v1/warehouses and
// /api/v1/inventory-settings; the database functions check the permission for
// the warehouse's branch again, and audit.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  createWarehouseSchema,
  inventorySettingsSchema,
  updateWarehouseSchema,
} from "@/modules/inventory";
import {
  createWarehouse,
  deleteWarehouse,
  getWarehouse,
  updateInventorySettings,
  updateWarehouse,
} from "@/modules/inventory/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const uuid = z.uuid();

export async function createWarehouseAction(values: unknown): Promise<ActionResult> {
  return runAction("warehouses.create", async () => {
    const ctx = await getActionContext();
    const input = createWarehouseSchema.parse(values);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.warehouse.create",
      branchId: input.branchId,
    });
    await createWarehouse(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}

export async function updateWarehouseAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("warehouses.update", async () => {
    const ctx = await getActionContext();
    const input = updateWarehouseSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "inventory.warehouse.update" });
    const warehouse = await getWarehouse(ctx.client, ctx.tenant.id, uuid.parse(id));
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.warehouse.update",
      branchId: warehouse.branchId,
    });
    await updateWarehouse(ctx.client, warehouse.id, input);
    refresh();
    return undefined;
  });
}

export async function deleteWarehouseAction(id: string): Promise<ActionResult> {
  return runAction("warehouses.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "inventory", permission: "inventory.warehouse.delete" });
    const warehouse = await getWarehouse(ctx.client, ctx.tenant.id, uuid.parse(id));
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.warehouse.delete",
      branchId: warehouse.branchId,
    });
    await deleteWarehouse(ctx.client, warehouse.id);
    refresh();
    return undefined;
  });
}

export async function updateInventorySettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("inventory.settings.update", async () => {
    const ctx = await getActionContext();
    const input = inventorySettingsSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "business_admin.settings.update" });
    await updateInventorySettings(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}
