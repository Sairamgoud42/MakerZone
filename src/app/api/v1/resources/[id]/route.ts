// /api/v1/resources/{id} (Task 7.3)
//   GET     (appointments.booking_policy.view)
//   PATCH   { name?, type?, isActive?, serviceIds? }; the branch never changes;
//           serviceIds replaces the list (appointments.booking_policy.manage
//           in its branch); 200 with the resource
//   DELETE  soft; its services let go of it; 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateResourceSchema } from "@/modules/appointments";
import { deleteResource, getResource, updateResource } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/resources/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "appointments.booking_policy.view" });
    return getResource(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/resources/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/resources/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateResourceSchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    return updateResource(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/resources/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/resources/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    await deleteResource(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/resources/[id]" },
);
