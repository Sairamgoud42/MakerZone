// /api/v1/stock-balances (FR-INV-02, D10): stock per item and warehouse
//   GET  ?warehouseId=&q=&low=true  on hand, reserved, average cost and value,
//        by product name; q matches a product name or SKU, or is the exact
//        barcode; low: at or below the minimum stock. The caller's branches'
//        warehouses only (inventory.stock.view)
import { parseQuery, route } from "@/lib/http";
import { listStockQuerySchema } from "@/modules/inventory";
import { listStock } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.view" });
    const query = parseQuery(request, listStockQuerySchema);
    return { data: await listStock(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/stock-balances" },
);
