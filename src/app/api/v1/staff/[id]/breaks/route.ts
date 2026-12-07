// /api/v1/staff/{id}/breaks (FR-APT-04): one-off breaks (recurring breaks
// are part of /schedules).
//   GET   ?from=2026-12-01  by date (core.staff.view)
//   POST  { date, start, end, reason? } (core.staff.update and every branch
//         the staff member works at); 201 with the break
import { z } from "zod";

import { parseJson, parseParams, parseQuery, route } from "@/lib/http";
import { isoDate, oneOffBreakSchema } from "@/modules/appointments";
import { createBreak, listBreaks } from "@/modules/appointments/server";
import { getStaff } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });
const querySchema = z.object({ from: isoDate.optional() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/breaks">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.view" });
    const query = parseQuery(request, querySchema);
    const [, data] = await Promise.all([
      getStaff(ctx.client, ctx.tenant.id, id),
      listBreaks(ctx.client, ctx.tenant.id, id, query),
    ]);
    return { data };
  },
  { name: "/api/v1/staff/[id]/breaks" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/breaks">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, oneOffBreakSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    return Response.json(await createBreak(ctx.client, id, input), { status: 201 });
  },
  { name: "/api/v1/staff/[id]/breaks" },
);
