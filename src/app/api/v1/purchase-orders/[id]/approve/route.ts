// POST /api/v1/purchase-orders/{id}/approve: a draft becomes approved, ready to
// send and receive against (inventory.purchase_order.approve at its branch);
// the order. Not a draft, or an inactive supplier: 409 / 422
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { approvePurchaseOrder, getPurchaseOrder } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/purchase-orders/[id]/approve">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.approve" });
    const order = await getPurchaseOrder(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.purchase_order.approve",
      branchId: order.branchId,
    });
    await approvePurchaseOrder(ctx.client, id);
    return getPurchaseOrder(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/purchase-orders/[id]/approve" },
);
