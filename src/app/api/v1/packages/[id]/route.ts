// /api/v1/packages/{id} (Task 11.1)
//   GET     (core.service.view)
//   PATCH   any of POST's fields; items replaces the list (core.service.update,
//           all branches); 200 with the package
//   DELETE  soft (core.service.delete, all branches); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updatePackageSchema } from "@/modules/salon";
import { deletePackage, getPackage, updatePackage } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/packages/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.view" });
    return getPackage(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/packages/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/packages/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updatePackageSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.update" });
    return updatePackage(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/packages/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/packages/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.delete" });
    await deletePackage(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/packages/[id]" },
);
