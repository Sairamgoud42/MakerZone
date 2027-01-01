// /api/v1/purchase-orders/{id}, a purchase order of the active business
//   GET    the order with its lines (inventory.purchase_order.view at its branch)
//   PATCH  a draft's supplierId, warehouseId (of the same branch), orderDate (in
//          the same financial year), expectedDate, notes or lines (replacing
//          them all); a new supplier works the GST out again
//          (inventory.purchase_order.update at its branch); the order. Not a
//          draft: 409
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updatePurchaseOrderSchema } from "@/modules/inventory";
import { getPurchaseOrder, updatePurchaseOrder } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/purchase-orders/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.view" });
    return getPurchaseOrder(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/purchase-orders/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/purchase-orders/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updatePurchaseOrderSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.update" });
    // 404 outside the business or their branches.
    const order = await getPurchaseOrder(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.purchase_order.update",
      branchId: order.branchId,
    });
    await updatePurchaseOrder(ctx.client, id, input);
    return getPurchaseOrder(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/purchase-orders/[id]" },
);
