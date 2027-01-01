// /api/v1/product-variants/{id}, a variant of a product of the active business
//   GET     the variant with its product (core.product.view)
//   PATCH   any field; the SKU and selling price stay set (core.product.update;
//           all branches)
//   DELETE  remove it; a product keeps at least one (core.product.update; all
//           branches); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateProductVariantSchema } from "@/modules/core";
import {
  deleteProductVariant,
  getProductVariant,
  updateProductVariant,
} from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/product-variants/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.view" });
    return getProductVariant(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/product-variants/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/product-variants/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateProductVariantSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    await getProductVariant(ctx.client, ctx.tenant.id, id); // 404 outside the active business
    await updateProductVariant(ctx.client, id, input);
    return getProductVariant(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/product-variants/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/product-variants/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    await getProductVariant(ctx.client, ctx.tenant.id, id);
    await deleteProductVariant(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/product-variants/[id]" },
);
