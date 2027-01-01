// /api/v1/purchase-orders (FR-INV-05): what the business orders from suppliers
//   GET   ?status=open|all|draft|approved|partially_received|received|cancelled
//         &supplierId=&warehouseId=&q=&page=&pageSize= { items, total, page,
//         pageSize } newest first; open (default): not yet received or
//         cancelled; q: part of the number (inventory.purchase_order.view, the
//         branches they work in)
//   POST  { supplierId, warehouseId, orderDate?, expectedDate?, notes?,
//         lines: [{ variantId, quantity, unitCost?, taxRateId? }] } a draft
//         with the branch's next number (PO/26-27/0001); no cost: the item's
//         purchase price; no taxRateId: the product's GST rate, null: none.
//         GST is CGST + SGST from a supplier in the branch's state, IGST from
//         another, none from one without a GSTIN (inventory.purchase_order.create
//         at the warehouse's branch); 201 with the order
import { parseJson, parseQuery, route } from "@/lib/http";
import { createPurchaseOrderSchema, listPurchaseOrdersQuerySchema } from "@/modules/inventory";
import {
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
} from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.view" });
    return listPurchaseOrders(
      ctx.client,
      ctx.tenant.id,
      parseQuery(request, listPurchaseOrdersQuerySchema),
    );
  },
  { name: "/api/v1/purchase-orders" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createPurchaseOrderSchema);
    // The database checks the permission at the warehouse's branch.
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.create" });
    const { id } = await createPurchaseOrder(ctx.client, ctx.tenant.id, input);
    return Response.json(await getPurchaseOrder(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/purchase-orders" },
);
