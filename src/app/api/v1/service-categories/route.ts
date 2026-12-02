// /api/v1/service-categories (FR-CORE-03)
//   GET   categories in display order (core.service.view)
//   POST  { name } create, added last (core.service.create; all branches)
import { parseJson, route } from "@/lib/http";
import { categoryNameSchema } from "@/modules/core";
import { createServiceCategory, listServiceCategories } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.service.view" });
    return { data: await listServiceCategories(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/service-categories" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const { name } = await parseJson(request, categoryNameSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.create" });
    const id = await createServiceCategory(ctx.client, ctx.tenant.id, name);
    const created = (await listServiceCategories(ctx.client, ctx.tenant.id)).find(
      (c) => c.id === id,
    );
    return Response.json(created, { status: 201 });
  },
  { name: "/api/v1/service-categories" },
);
