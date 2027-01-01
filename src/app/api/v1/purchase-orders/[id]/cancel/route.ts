// POST /api/v1/purchase-orders/{id}/cancel { reason? }: a draft or approved
// order with nothing received yet is cancelled (inventory.purchase_order.delete
// at its branch); the order. Otherwise 409
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { cancelPurchaseOrderSchema } from "@/modules/inventory";
import { cancelPurchaseOrder, getPurchaseOrder } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/purchase-orders/[id]/cancel">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, cancelPurchaseOrderSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.delete" });
    const order = await getPurchaseOrder(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.purchase_order.delete",
      branchId: order.branchId,
    });
    await cancelPurchaseOrder(ctx.client, id, input.reason);
    return getPurchaseOrder(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/purchase-orders/[id]/cancel" },
);
