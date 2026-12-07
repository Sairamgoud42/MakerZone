// /api/v1/appointments/{id}/reschedule (Task 7.7: the calendar's drag and "Move")
//   POST  { startAt, version, lineId?, staffId? } → the appointment, moved.
//         Its services stay one after another and are re-checked like a new
//         booking (409 SLOT_UNAVAILABLE); lineId + staffId hands one of them
//         to someone else. A stale version answers 409 CONFLICT (reload).
//         Booked or confirmed only. (appointments.appointment.update in its
//         branch)
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { rescheduleAppointmentSchema } from "@/modules/appointments";
import { getAppointment, rescheduleAppointment } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/appointments/[id]/reschedule">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, rescheduleAppointmentSchema);
    const before = await getAppointment(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.appointment.update",
      branchId: before.branchId,
    });
    await rescheduleAppointment(ctx.client, id, input);
    return getAppointment(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/appointments/[id]/reschedule" },
);
