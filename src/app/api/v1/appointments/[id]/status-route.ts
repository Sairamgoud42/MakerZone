// The status endpoints of an appointment (Task 7.8): /confirm, /check-in,
// /start, /complete, /cancel and /no-show. Each POST { version, reason? } →
// the appointment in its new status. The database decides whether the change
// is allowed now: 409 CONFLICT when its status or time doesn't allow it (or
// the version is stale). (appointments.appointment.update in its branch)
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import {
  STATUS_ACTIONS,
  appointmentStatusChangeSchema,
  type TargetStatus,
} from "@/modules/appointments";
import { getAppointment, setAppointmentStatus } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export function statusRoute(status: TargetStatus) {
  return route(
    async (request, context: { params: Promise<{ id: string }> }) => {
      const ctx = await getRequestContext(request);
      const { id } = await parseParams(context.params, paramsSchema);
      const input = await parseJson(request, appointmentStatusChangeSchema);
      const before = await getAppointment(ctx.client, ctx.tenant.id, id);
      requireAccess(ctx, {
        module: "appointments",
        permission: "appointments.appointment.update",
        branchId: before.branchId,
      });
      await setAppointmentStatus(ctx.client, id, status, input);
      return getAppointment(ctx.client, ctx.tenant.id, id);
    },
    { name: `/api/v1/appointments/[id]/${STATUS_ACTIONS[status]}` },
  );
}
