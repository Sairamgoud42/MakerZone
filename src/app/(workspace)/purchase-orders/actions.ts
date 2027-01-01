"use server";

// Purchase orders from the workspace pages (FR-INV-05). Same guards and
// services as /api/v1/purchase-orders; the database functions check again (at
// the order's branch) and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  updatePurchaseOrderSchema,
} from "@/modules/inventory";
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  updatePurchaseOrder,
} from "@/modules/inventory/server";
import type { PermissionKey } from "@/modules/registry";
import { getActionContext, requireAccess, type RequestContext } from "@/modules/tenants/server";

const orderId = z.uuid();

/** The order (404 outside the business or their branches), after the permission at its branch. */
async function orderFor(ctx: RequestContext, id: string, permission: PermissionKey<"inventory">) {
  requireAccess(ctx, { module: "inventory", permission });
  const order = await getPurchaseOrder(ctx.client, ctx.tenant.id, orderId.parse(id));
  requireAccess(ctx, { module: "inventory", permission, branchId: order.branchId });
  return order;
}

export async function createPurchaseOrderAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("purchase_orders.create", async () => {
    const ctx = await getActionContext();
    const input = createPurchaseOrderSchema.parse(values);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.create" });
    return createPurchaseOrder(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/purchase-orders/${result.data.id}?created=1`);
}

export async function updatePurchaseOrderAction(
  id: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("purchase_orders.update", async () => {
    const ctx = await getActionContext();
    const input = updatePurchaseOrderSchema.parse(values);
    const order = await orderFor(ctx, id, "inventory.purchase_order.update");
    await updatePurchaseOrder(ctx.client, order.id, input);
    refresh();
    return undefined;
  });
}

export async function approvePurchaseOrderAction(id: string): Promise<ActionResult> {
  return runAction("purchase_orders.approve", async () => {
    const ctx = await getActionContext();
    const order = await orderFor(ctx, id, "inventory.purchase_order.approve");
    await approvePurchaseOrder(ctx.client, order.id);
    refresh();
    return undefined;
  });
}

export async function cancelPurchaseOrderAction(
  id: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("purchase_orders.cancel", async () => {
    const ctx = await getActionContext();
    const input = cancelPurchaseOrderSchema.parse(values);
    const order = await orderFor(ctx, id, "inventory.purchase_order.delete");
    await cancelPurchaseOrder(ctx.client, order.id, input.reason);
    refresh();
    return undefined;
  });
}
