// /api/v1/product-categories (FR-INV-01)
//   GET   top-level categories in display order, each followed by its
//         subcategories (core.product.view)
//   POST  { name, parentId? } create, added last among its siblings; parentId
//         makes it a subcategory (core.product.create; all branches)
import { parseJson, route } from "@/lib/http";
import { createProductCategorySchema } from "@/modules/core";
import { createProductCategory, listProductCategories } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.product.view" });
    return { data: await listProductCategories(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/product-categories" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createProductCategorySchema);
    requireAccess(ctx, { module: "core", permission: "core.product.create" });
    const id = await createProductCategory(ctx.client, ctx.tenant.id, input);
    const created = (await listProductCategories(ctx.client, ctx.tenant.id)).find(
      (c) => c.id === id,
    );
    return Response.json(created, { status: 201 });
  },
  { name: "/api/v1/product-categories" },
);
