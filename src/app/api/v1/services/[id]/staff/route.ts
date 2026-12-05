// /api/v1/services/{id}/staff (FR-APT-01): who performs a service, with
// their own duration / price where set.
//   GET  { data: [{ staffId, serviceId, durationOverride, priceOverride }] }
//        (core.service.view); 404 for a service of another business
//   PUT  { staff: [{ staffId, durationOverride?, priceOverride? }] } replaces
//        the list (core.staff.update; only rows that change need the caller's
//        branch scope, so a branch manager leaves other branches' staff as
//        they are); 204
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { serviceStaffSchema } from "@/modules/appointments";
import { listServiceStaff, setServiceStaff } from "@/modules/appointments/server";
import { getService } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/services/[id]/staff">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.service.view" });
    const [, data] = await Promise.all([
      getService(ctx.client, ctx.tenant.id, id),
      listServiceStaff(ctx.client, ctx.tenant.id, id),
    ]);
    return { data };
  },
  { name: "/api/v1/services/[id]/staff" },
);

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/services/[id]/staff">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, serviceStaffSchema);
    requireAccess(ctx, { module: "appointments", permission: "core.staff.update" });
    await setServiceStaff(ctx.client, id, input);
  },
  { name: "/api/v1/services/[id]/staff" },
);
