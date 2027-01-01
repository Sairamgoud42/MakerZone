// GET /api/v1/goods-receipts/{id}: a goods receipt with its lines
// (inventory.stock.view at its branch). Receipts never change: a purchase
// return or a stock adjustment corrects one.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getGoodsReceipt } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/goods-receipts/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.view" });
    return getGoodsReceipt(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/goods-receipts/[id]" },
);
