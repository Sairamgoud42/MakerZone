// /api/v1/suppliers/{id}, a supplier of the active business
//   GET     the supplier (inventory.purchase_order.view)
//   PATCH   any POST field; null or blank clears an optional one
//           (inventory.purchase_order.update); the supplier
//   DELETE  remove it; its name, code and GSTIN are free again
//           (inventory.purchase_order.delete); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateSupplierSchema } from "@/modules/inventory";
import { deleteSupplier, getSupplier, updateSupplier } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/suppliers/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.view" });
    return getSupplier(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/suppliers/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/suppliers/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateSupplierSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.update" });
    await getSupplier(ctx.client, ctx.tenant.id, id); // 404 outside the business
    await updateSupplier(ctx.client, id, input);
    return getSupplier(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/suppliers/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/suppliers/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.delete" });
    await getSupplier(ctx.client, ctx.tenant.id, id);
    await deleteSupplier(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/suppliers/[id]" },
);
