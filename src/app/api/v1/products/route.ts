// /api/v1/products (FR-CORE-04, FR-INV-01), the active business's product catalogue
//   GET   ?q=&categoryId=  by name, with their variants. q matches the name,
//         brand, a SKU or a barcode; categoryId includes its subcategories
//         (core.product.view)
//   POST  create, with 1 to 100 variants (core.product.create; members with
//         all branches; the plan's products limit, 402)
// The guard runs first; create_product checks permission, all branches and the
// limit again in the database and audits.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createProductSchema, listProductsQuerySchema } from "@/modules/core";
import { createProduct, getProduct, listProducts } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.product.view" });
    const query = parseQuery(request, listProductsQuerySchema);
    return { data: await listProducts(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/products" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createProductSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.create" });
    const id = await createProduct(ctx.client, ctx.tenant.id, input);
    return Response.json(await getProduct(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/products" },
);
