// /api/v1/staff-leaves (FR-APT-05): leave across the business, e.g. requests
// awaiting approval.
//   GET  ?status=requested&from=&to=  by start (core.staff_leave.view; the
//        Staff role sees only their own)
import { parseQuery, route } from "@/lib/http";
import { listLeaveQuerySchema } from "@/modules/appointments";
import { listLeave } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "appointments", permission: "core.staff_leave.view" });
    const query = parseQuery(request, listLeaveQuerySchema);
    return { data: await listLeave(ctx.client, ctx.tenant.id, query) };
  },
  { name: "/api/v1/staff-leaves" },
);
