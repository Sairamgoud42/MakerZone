// /api/v1/opening-stock (FR-INV-03): what a warehouse holds when the business
// starts using Inventory
//   POST  { warehouseId, note?, lines: [{ variantId, quantity, unitCost? }] }
//         1 to 200 items, each once and not yet counted at the warehouse;
//         unitCost blank: the purchase price, else 0 (inventory.stock.create,
//         for the warehouse's branch); 201 with { id, lines }
import { parseJson, route } from "@/lib/http";
import { openingStockSchema } from "@/modules/inventory";
import { getWarehouse, recordOpeningStock } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, openingStockSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.create" });
    const warehouse = await getWarehouse(ctx.client, ctx.tenant.id, input.warehouseId);
    requireAccess(ctx, {
      module: "inventory",
      permission: "inventory.stock.create",
      branchId: warehouse.branchId,
    });
    return Response.json(await recordOpeningStock(ctx.client, ctx.tenant.id, input), {
      status: 201,
    });
  },
  { name: "/api/v1/opening-stock" },
);
