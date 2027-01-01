// /api/v1/warehouses (FR-INV-02): where stock is kept, each in a branch
//   GET   the warehouses of the caller's branches, by branch, each branch's
//         default first (inventory.warehouse.view)
//   POST  { branchId, name, code?, isDefault? } no code: WH-1, WH-2, …; the
//         first of a branch is its default (inventory.warehouse.create, for
//         that branch); 201 with the warehouse
import { parseJson, route } from "@/lib/http";
import { createWarehouseSchema } from "@/modules/inventory";
import { createWarehouse, getWarehouse, listWarehouses } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.warehouse.view" });
    return { data: await listWarehouses(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/warehouses" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createWarehouseSchema);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.warehouse.create",
      branchId: input.branchId,
    });
    const id = await createWarehouse(ctx.client, ctx.tenant.id, input);
    return Response.json(await getWarehouse(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/warehouses" },
);
