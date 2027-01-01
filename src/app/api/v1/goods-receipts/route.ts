// /api/v1/goods-receipts (FR-INV-04): goods that arrived at a warehouse
//   GET   ?purchaseOrderId=&supplierId=&warehouseId=&q=&page=&pageSize=
//         { items, total, page, pageSize } newest first; q: part of the number
//         or the supplier's reference (inventory.stock.view, the branches they
//         work in)
//   POST  { purchaseOrderId } (an approved or partly received order: its
//         supplier and warehouse) or { supplierId, warehouseId } (direct),
//         with receivedDate? (default today), supplierRef?, notes?, lines:
//         [{ variantId, quantity, unitCost? }]; no cost: the order line's,
//         else the item's purchase price. Moves the stock in and updates the
//         order; a line can't take more than is still to come
//         (inventory.stock.create at the warehouse's branch); 201 with the receipt
import { parseJson, parseQuery, route } from "@/lib/http";
import { createGoodsReceiptSchema, listGoodsReceiptsQuerySchema } from "@/modules/inventory";
import { createGoodsReceipt, getGoodsReceipt, listGoodsReceipts } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.view" });
    return listGoodsReceipts(
      ctx.client,
      ctx.tenant.id,
      parseQuery(request, listGoodsReceiptsQuerySchema),
    );
  },
  { name: "/api/v1/goods-receipts" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createGoodsReceiptSchema);
    // The database checks the permission at the warehouse's branch.
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.create" });
    const { id } = await createGoodsReceipt(ctx.client, ctx.tenant.id, input);
    return Response.json(await getGoodsReceipt(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/goods-receipts" },
);
