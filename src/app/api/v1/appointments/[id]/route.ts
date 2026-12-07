// /api/v1/appointments/{id} (Task 7.6)
//   GET   the appointment with its services (appointments.appointment.view
//         in its branch; another branch's reads as not found)
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAppointment } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/appointments/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "appointments.appointment.view" });
    return getAppointment(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/appointments/[id]" },
);
