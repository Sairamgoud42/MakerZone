// /api/v1/staff/{id}/schedules (FR-APT-03, FR-APT-04): the weekly schedule.
//   GET  { hours: [{ weekday, branchId, start, end }], breaks: [{ weekday, start, end }] }
//        (core.staff.view); weekdays "mon" … "sun", local times "09:30"
//   PUT  the same body replaces both (core.staff.update and every branch the
//        staff member works at); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { scheduleSchema } from "@/modules/appointments";
import { getSchedule, setSchedule } from "@/modules/appointments/server";
import { getStaff } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/schedules">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.view" });
    const [, schedule] = await Promise.all([
      getStaff(ctx.client, ctx.tenant.id, id),
      getSchedule(ctx.client, ctx.tenant.id, id),
    ]);
    return schedule;
  },
  { name: "/api/v1/staff/[id]/schedules" },
);

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/schedules">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, scheduleSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await setSchedule(ctx.client, id, input);
  },
  { name: "/api/v1/staff/[id]/schedules" },
);
