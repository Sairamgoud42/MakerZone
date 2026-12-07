// /api/v1/appointments/{id}/history (Task 7.8)
//   GET   its status history, oldest first: the booking, then each change
//         with who, when, why and whether it was late under the booking
//         rules. (appointments.appointment.view in its branch)
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAppointment, listAppointmentHistory } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/appointments/[id]/history">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "appointments.appointment.view" });
    // Not found outside the branches the caller sees.
    await getAppointment(ctx.client, ctx.tenant.id, id);
    return { data: await listAppointmentHistory(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/appointments/[id]/history" },
);
