// /api/public/me/bookings (FR-APT-14, Task 10.8): the signed-in customer's
// bookings with this business (a year back, the latest 50), newest first.
// On a business's own host only, with the portal's session cookie.
//   GET  → { data: { customer: { name, phone, email }, bookings: [{ id,
//        status, startAt, endAt, localStart, branchName, branchPhone,
//        staffName, services, total, currency, deposit, cancel: { allowed,
//        until, refund, reason } }] } }. 401 UNAUTHENTICATED when signed out.
import { route } from "@/lib/http";
import {
  customerCaller,
  listCustomerBookings,
  requireCustomer,
} from "@/modules/appointments/server";

export const GET = route(
  async (request) => {
    const { tenantId, customer } = await requireCustomer(request);
    const bookings = await listCustomerBookings(
      tenantId,
      customer.customerId,
      customerCaller(request),
    );
    return Response.json(
      {
        data: {
          customer: { name: customer.name, phone: customer.phone, email: customer.email },
          bookings,
        },
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  },
  { name: "/api/public/me/bookings" },
);
