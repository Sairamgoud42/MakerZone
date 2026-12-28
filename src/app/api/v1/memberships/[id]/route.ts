// /api/v1/memberships/{id} (Task 11.2)
//   GET     (core.service.view)
//   PATCH   any of POST's fields but kind; services replaces the list
//           (core.service.update, all branches); 200 with the membership
//   DELETE  soft: no longer sold, customers keep theirs (core.service.delete,
//           all branches); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateMembershipSchema } from "@/modules/salon";
import { deleteMembership, getMembership, updateMembership } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/memberships/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.view" });
    return getMembership(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/memberships/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/memberships/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateMembershipSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.update" });
    return updateMembership(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/memberships/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/memberships/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "salon", permission: "core.service.delete" });
    await deleteMembership(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/memberships/[id]" },
);
