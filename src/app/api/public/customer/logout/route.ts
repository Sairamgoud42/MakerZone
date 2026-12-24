// /api/public/customer/logout (Task 10.8): signs the customer out of the
// portal on this business's site.
//   POST  (no body) → 204, the session ended and its cookie removed.
import { route } from "@/lib/http";
import {
  clearedSessionCookie,
  customerToken,
  signOutCustomer,
  siteTenantId,
} from "@/modules/appointments/server";

export const POST = route(
  async (request) => {
    const tenantId = siteTenantId(request);
    await signOutCustomer(tenantId, customerToken(request));
    return new Response(null, {
      status: 204,
      headers: { "set-cookie": clearedSessionCookie(request), "cache-control": "no-store" },
    });
  },
  { name: "/api/public/customer/logout" },
);
