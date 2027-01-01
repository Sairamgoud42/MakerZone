// /api/v1/products/{id}, a product of the active business
//   GET     the product with its variants (core.product.view)
//   PATCH   its own fields; variants change through /api/v1/product-variants
//           (core.product.update; all branches)
//   DELETE  remove it and its variants from the catalogue (core.product.delete;
//           all branches); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateProductSchema } from "@/modules/core";
import { deleteProduct, getProduct, updateProduct } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/products/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.view" });
    return getProduct(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/products/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/products/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateProductSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    await getProduct(ctx.client, ctx.tenant.id, id); // 404 outside the active business
    await updateProduct(ctx.client, id, input);
    return getProduct(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/products/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/products/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.delete" });
    await getProduct(ctx.client, ctx.tenant.id, id);
    await deleteProduct(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/products/[id]" },
);
