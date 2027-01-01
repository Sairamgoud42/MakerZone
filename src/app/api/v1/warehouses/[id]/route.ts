// /api/v1/warehouses/{id}, a warehouse of the active business
//   GET     the warehouse (inventory.warehouse.view)
//   PATCH   { name?, code?, isDefault?: true } the branch stays
//           (inventory.warehouse.update, for its branch)
//   DELETE  remove an empty warehouse; the default only as the branch's last
//           (inventory.warehouse.delete, for its branch); 204. With stock: 409
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateWarehouseSchema } from "@/modules/inventory";
import { deleteWarehouse, getWarehouse, updateWarehouse } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/warehouses/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.warehouse.view" });
    return getWarehouse(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/warehouses/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/warehouses/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateWarehouseSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.warehouse.update" });
    const warehouse = await getWarehouse(ctx.client, ctx.tenant.id, id); // 404 outside the business
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.warehouse.update",
      branchId: warehouse.branchId,
    });
    await updateWarehouse(ctx.client, id, input);
    return getWarehouse(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/warehouses/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/warehouses/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.warehouse.delete" });
    const warehouse = await getWarehouse(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.warehouse.delete",
      branchId: warehouse.branchId,
    });
    await deleteWarehouse(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/warehouses/[id]" },
);
