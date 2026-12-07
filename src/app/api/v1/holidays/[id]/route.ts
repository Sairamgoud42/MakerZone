// /api/v1/holidays/{id} (FR-APT-06)
//   GET     (appointments.booking_policy.view)
//   PATCH   any field; isFullDay true clears the times
//           (appointments.booking_policy.manage in the old and new branch)
//   DELETE  204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateHolidaySchema } from "@/modules/appointments";
import { deleteHoliday, getHoliday, updateHoliday } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/holidays/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "appointments.booking_policy.view" });
    return getHoliday(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/holidays/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/holidays/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateHolidaySchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    return updateHoliday(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/holidays/[id]" },
);

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/holidays/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.booking_policy.manage",
    });
    await deleteHoliday(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/holidays/[id]" },
);
