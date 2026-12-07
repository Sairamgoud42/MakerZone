// /api/v1/availability (FR-APT-07, Task 7.5): free start times.
//   GET  ?branchId=&serviceId=&date=2027-01-04&staffId=&online=true
//        { data: [{ startAt, endAt, localStart, staffId, resourceId }], timeZone }
//        by start; without staffId, anyone who performs the service there (one
//        entry each). date and localStart are wall-clock at the branch, in
//        timeZone; startAt / endAt are instants. online=true: as the booking
//        portal sees it (online services, the booking rules' lead time and
//        window). (appointments.appointment.view in the branch)
import { parseQuery, route } from "@/lib/http";
import { slotsQuerySchema } from "@/modules/appointments";
import { findSlots, getBranchTimeZone } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, slotsQuerySchema);
    requireAccess(ctx, {
      module: "appointments",
      permission: "appointments.appointment.view",
      branchId: query.branchId,
    });
    const [data, timeZone] = await Promise.all([
      findSlots(ctx.client, ctx.tenant.id, query),
      getBranchTimeZone(ctx.client, ctx.tenant.id, query.branchId),
    ]);
    return { data, timeZone };
  },
  { name: "/api/v1/availability" },
);
