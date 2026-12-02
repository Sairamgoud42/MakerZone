// /api/v1/service-categories/{id}
//   PATCH   { name?, sort? } (core.service.update; all branches)
//   DELETE  remove; its services become uncategorised (core.service.delete); 204
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { categoryNameSchema } from "@/modules/core";
import {
  deleteServiceCategory,
  listServiceCategories,
  updateServiceCategory,
} from "@/modules/core/server";
import { getRequestContext, requireAccess, type RequestContext } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });
const patchSchema = categoryNameSchema
  .partial()
  .extend({ sort: z.number().int().min(0).max(10000).optional() })
  .refine((v) => v.name !== undefined || v.sort !== undefined, {
    error: "Send at least one change.",
  });

/** The category, if it belongs to the active business. */
async function categoryOf(ctx: RequestContext, id: string) {
  const category = (await listServiceCategories(ctx.client, ctx.tenant.id)).find(
    (c) => c.id === id,
  );
  if (!category) throw new AppError("NOT_FOUND", { message: "Category not found." });
  return category;
}

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/service-categories/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const changes = await parseJson(request, patchSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.update" });
    await categoryOf(ctx, id);
    await updateServiceCategory(ctx.client, id, changes);
    return categoryOf(ctx, id);
  },
  { name: "/api/v1/service-categories/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/service-categories/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.delete" });
    await categoryOf(ctx, id);
    await deleteServiceCategory(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/service-categories/[id]" },
);
