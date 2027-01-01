// /api/v1/product-variants (FR-INV-01): what is stocked and priced
//   GET   ?productId=&q=&barcode=  variants with their product, by SKU. q
//         matches a SKU or the product name; barcode is exact, for scanners
//         (core.product.view)
//   POST  { productId, attributes, sku?, barcode?, purchasePrice?,
//         sellingPrice, mrp?, minStock?, reorderQty? } add a variant. Next to
//         others, each variant needs options with the same names
//         (core.product.update; all branches)
import { parseJson, parseQuery, route } from "@/lib/http";
import { createProductVariantSchema, listProductVariantsQuerySchema } from "@/modules/core";
import {
  createProductVariant,
  getProduct,
  getProductVariant,
  listProductVariants,
} from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.product.view" });
    const query = parseQuery(request, listProductVariantsQuerySchema);
    return { data: await listProductVariants(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/product-variants" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const { productId, ...input } = await parseJson(request, createProductVariantSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    await getProduct(ctx.client, ctx.tenant.id, productId); // 404 outside the active business
    const id = await createProductVariant(ctx.client, productId, input);
    return Response.json(await getProductVariant(ctx.client, ctx.tenant.id, id), { status: 201 });
  },
  { name: "/api/v1/product-variants" },
);
