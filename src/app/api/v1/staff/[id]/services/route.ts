// /api/v1/staff/{id}/services (FR-APT-02): the services a staff member
// performs, with their own duration / price where set.
//   GET  { data: [{ staffId, serviceId, durationOverride, priceOverride }] }
//        (core.staff.view); 404 for staff of another business
//   PUT  { services: [{ serviceId, durationOverride?, priceOverride? }] }
//        replaces the list (core.staff.update and every branch the staff
//        member works at); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { staffServicesSchema } from "@/modules/appointments";
import { listStaffServices, setStaffServices } from "@/modules/appointments/server";
import { getStaff } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/services">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.view" });
    const [, data] = await Promise.all([
      getStaff(ctx.client, ctx.tenant.id, id),
      listStaffServices(ctx.client, ctx.tenant.id, id),
    ]);
    return { data };
  },
  { name: "/api/v1/staff/[id]/services" },
);

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/staff/[id]/services">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, staffServicesSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await setStaffServices(ctx.client, id, input);
  },
  { name: "/api/v1/staff/[id]/services" },
);
