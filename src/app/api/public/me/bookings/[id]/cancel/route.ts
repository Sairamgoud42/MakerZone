// /api/public/me/bookings/{id}/cancel (FR-APT-14, Task 10.8): the signed-in
// customer cancels one of their bookings online, until the cut-off of the
// booking rules it was made under. A paid deposit is refunded as those rules
// say (Task 10.7); the team is told in the app.
//   POST  { reason? } → { data: booking (as GET /api/public/me/bookings) }.
//         401 signed out, 404 not theirs, 409 CONFLICT when it is too late
//         (call the business) or no longer booked.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { customerCancelSchema } from "@/modules/appointments";
import {
  cancelCustomerBooking,
  customerCaller,
  requireCustomer,
} from "@/modules/appointments/server";

const paramsSchema = z.object({ id: z.uuid({ error: "Booking not found." }) });
type Context = RouteContext<"/api/public/me/bookings/[id]/cancel">;

export const POST = route(
  async (request, context: Context) => {
    const { tenantId, customer } = await requireCustomer(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, customerCancelSchema);
    const data = await cancelCustomerBooking(
      tenantId,
      customer.customerId,
      id,
      input,
      customerCaller(request),
    );
    return { data };
  },
  { name: "/api/public/me/bookings/[id]/cancel" },
);
