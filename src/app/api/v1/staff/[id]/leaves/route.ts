// /api/v1/staff/{id}/leaves (FR-APT-05): a staff member's leave.
//   GET   ?status=requested,approved&from=&to=  by start (core.staff_leave.view;
//         the Staff role sees only their own)
//   POST  { startDate, endDate?, startTime?, endTime?, leaveType, note? }
//         (core.staff_leave.create; the Staff role only for themselves). Approved
//         at once when the caller could approve it, else awaiting approval;
//         201 with the leave. Overlapping leave: 409.
import { z } from "zod";

import { parseJson, parseParams, parseQuery, route } from "@/lib/http";
import { leaveRequestSchema, listLeaveQuerySchema } from "@/modules/appointments";
import { listLeave, requestLeave } from "@/modules/appointments/server";
import { getStaff } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/leaves">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff_leave.view" });
    const query = parseQuery(request, listLeaveQuerySchema);
    const [, data] = await Promise.all([
      getStaff(ctx.client, ctx.tenant.id, id),
      listLeave(ctx.client, ctx.tenant.id, { ...query, staffId: id }),
    ]);
    return { data };
  },
  { name: "/api/v1/staff/[id]/leaves" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/leaves">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, leaveRequestSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff_leave.create" });
    return Response.json(await requestLeave(ctx.client, id, input), { status: 201 });
  },
  { name: "/api/v1/staff/[id]/leaves" },
);
