// /api/v1/booking-policies (FR-APT-12, Task 7.4): the booking rules in force.
//   GET  { data: [the business's (built-in when none saved: id null, version 0),
//        then each branch with its own] } (appointments.booking_policy.view)
//   Change them at /api/v1/booking-policies/{business | branchId}.
import { route } from "@/lib/http";
import { listBookingPolicies } from "@/modules/appointments/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "appointments", permission: "appointments.booking_policy.view" });
    return { data: await listBookingPolicies(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/booking-policies" },
);
