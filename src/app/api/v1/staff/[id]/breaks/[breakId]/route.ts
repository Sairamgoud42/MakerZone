// /api/v1/staff/{id}/breaks/{breakId} (FR-APT-04)
//   DELETE  a one-off break (core.staff.update and every branch the staff
//           member works at); 204
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { deleteBreak } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid(), breakId: z.uuid() });

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/breaks/[breakId]">) => {
    const ctx = await getRequestContext(request);
    const { id, breakId } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await deleteBreak(ctx.client, ctx.tenant.id, id, breakId);
  },
  { name: "/api/v1/staff/[id]/breaks/[breakId]" },
);
