// /api/v1/suppliers (FR-INV-05): who the business buys from
//   GET   ?q=&status=active|inactive|all&page=&pageSize= { items, total, page,
//         pageSize } by name; q: name, code, contact, email, GSTIN or phone
//         digits (inventory.purchase_order.view)
//   POST  { name, code?, contactPerson?, phone?, email?, gstin?, stateCode?,
//         address?, paymentTermsDays?, notes?, isActive? } no code: SUP-1,
//         SUP-2, …; a GSTIN gives the state code (inventory.purchase_order.create);
//         201 with the supplier. A name, code or GSTIN once per business: 409
import { parseJson, parseQuery, route } from "@/lib/http";
import { createSupplierSchema, listSuppliersQuerySchema } from "@/modules/inventory";
import { createSupplier, getSupplier, listSuppliers } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.view" });
    return listSuppliers(ctx.client, ctx.tenant.id, parseQuery(request, listSuppliersQuerySchema));
  },
  { name: "/api/v1/suppliers" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createSupplierSchema);
    requireAccess(ctx, { module: "inventory", permission: "inventory.purchase_order.create" });
    const id = await createSupplier(ctx.client, ctx.tenant.id, input);
    return Response.json(await getSupplier(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/suppliers" },
);
