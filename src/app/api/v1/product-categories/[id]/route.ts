// /api/v1/product-categories/{id}
//   PATCH   { name?, sort?, parentId? } (core.product.update; all branches).
//           parentId null makes it a top-level category; one with
//           subcategories stays top-level.
//   DELETE  remove it and its subcategories; their products become
//           uncategorised (core.product.delete; all branches); 204
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { updateProductCategorySchema } from "@/modules/core";
import {
  deleteProductCategory,
  listProductCategories,
  updateProductCategory,
} from "@/modules/core/server";
import { getRequestContext, requireAccess, type RequestContext } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

/** The category, if it belongs to the active business. */
async function categoryOf(ctx: RequestContext, id: string) {
  const category = (await listProductCategories(ctx.client, ctx.tenant.id)).find(
    (c) => c.id === id,
  );
  if (!category) throw new AppError("NOT_FOUND", { message: "Category not found." });
  return category;
}

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/product-categories/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const changes = await parseJson(request, updateProductCategorySchema);
    requireAccess(ctx, { module: "core", permission: "core.product.update" });
    await categoryOf(ctx, id);
    await updateProductCategory(ctx.client, id, changes);
    return categoryOf(ctx, id);
  },
  { name: "/api/v1/product-categories/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/product-categories/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.product.delete" });
    await categoryOf(ctx, id);
    await deleteProductCategory(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/product-categories/[id]" },
);
