"use server";

// Suppliers from the workspace pages (FR-INV-05). Same guards and services as
// /api/v1/suppliers; the database functions check again and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { createSupplierSchema, updateSupplierSchema } from "@/modules/inventory";
import {
  createSupplier,
  deleteSupplier,
  getSupplier,
  updateSupplier,
} from "@/modules/inventory/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const supplierId = z.uuid();

export async function createSupplierAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("suppliers.create", async () => {
    const ctx = await getActionContext();
    const input = createSupplierSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.create" });
    return createSupplier(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/suppliers/${result.data}?created=1`);
}

export async function updateSupplierAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("suppliers.update", async () => {
    const ctx = await getActionContext();
    const input = updateSupplierSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.update" });
    // 404 for a supplier outside the active business.
    const supplier = await getSupplier(ctx.client, ctx.tenant.id, supplierId.parse(id));
    await updateSupplier(ctx.client, supplier.id, input);
    refresh();
    return undefined;
  });
}

export async function deleteSupplierAction(id: string): Promise<ActionResult> {
  const result = await runAction("suppliers.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.delete" });
    const supplier = await getSupplier(ctx.client, ctx.tenant.id, supplierId.parse(id));
    await deleteSupplier(ctx.client, supplier.id);
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/suppliers?deleted=1");
}
