// /api/v1/staff/{id}/leaves/{leaveId} (FR-APT-05)
//   PATCH  { status: "approved" | "rejected", note? }  decides a request
//          (core.staff_leave.approve, the staff member's branches, and not
//          your own leave unless you have all branches)
//          { status: "cancelled", note? }  cancels requested or approved leave
//          (approvers; anyone may withdraw their own request)
//          200 with the leave
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { leaveStatusSchema } from "@/modules/appointments";
import { setLeaveStatus } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid(), leaveId: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/leaves/[leaveId]">) => {
    const ctx = await getRequestContext(request);
    const { id, leaveId } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, leaveStatusSchema);
    requireAccess(ctx, {
      module: "appointments",
      permission:
        input.status === "cancelled" ? "core.staff_leave.create" : "core.staff_leave.approve",
    });
    return setLeaveStatus(ctx.client, id, leaveId, input);
  },
  { name: "/api/v1/staff/[id]/leaves/[leaveId]" },
);
