// /api/v1/services/{id}, a service of the active business
//   GET     the service with its branch exceptions (core.service.view)
//   PATCH   any field (core.service.update). Catalogue fields need all
//           branches; `branches` alone (availability and price per branch)
//           is allowed for the caller's own branches.
//   DELETE  remove from the catalogue (core.service.delete); 204. Past
//           appointments and invoices keep pointing at it.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateServiceSchema } from "@/modules/core";
import { deleteService, getService, updateService } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/services/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.view" });
    return getService(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/services/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/services/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateServiceSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.update" });
    await getService(ctx.client, ctx.tenant.id, id); // 404 outside the active business
    await updateService(ctx.client, id, input);
    return getService(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/services/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/services/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.service.delete" });
    await getService(ctx.client, ctx.tenant.id, id);
    await deleteService(ctx.client, id);
    return undefined;
  },
  { name: "/api/v1/services/[id]" },
);
