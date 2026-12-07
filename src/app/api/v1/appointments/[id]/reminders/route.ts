// /api/v1/appointments/{id}/reminders (FR-APT-15, Task 7.10)
//   GET   its reminder emails, latest first: when each is (or was) due and
//         whether it is scheduled, sent, failed or was cancelled because the
//         appointment changed. Queued and kept right by the database.
//         (appointments.appointment.view in its branch)
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAppointment, listAppointmentReminders } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/appointments/[id]/reminders">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "appointments.appointment.view" });
    // Not found outside the branches the caller sees.
    await getAppointment(ctx.client, ctx.tenant.id, id);
    return { data: await listAppointmentReminders(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/appointments/[id]/reminders" },
);
