// /api/v1/inventory-transactions (FR-INV-03, FR-INV-08): the stock ledger
//   GET  ?warehouseId=&variantId=&before=&limit=  movements, newest first, with
//        the balance after each; { data, nextBefore } (pass nextBefore as
//        before for older ones). The caller's branches' warehouses only
//        (inventory.stock.view). Movements are recorded by the documents that
//        move stock (opening stock now; receipts, sales, transfers later).
import { parseQuery, route } from "@/lib/http";
import { listStockLedgerQuerySchema } from "@/modules/inventory";
import { listStockLedger } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.view" });
    const query = parseQuery(request, listStockLedgerQuerySchema);
    return listStockLedger(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/inventory-transactions" },
);
