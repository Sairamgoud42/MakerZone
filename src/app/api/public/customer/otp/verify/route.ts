// /api/public/customer/otp/verify (FR-APT-14, Task 10.8): the code typed →
// signed in. On a business's own host only (see /api/public/booking).
//   POST  { phone, code } → 200 { data: { name } } and the session cookie
//         (httpOnly, this host only, 30 days). 422 VALIDATION_FAILED for a
//         wrong, expired or used code (5 tries each), 429 RATE_LIMITED.
import { parseJson, route } from "@/lib/http";
import { customerCodeVerifySchema } from "@/modules/appointments";
import {
  customerCaller,
  customerFromSession,
  sessionCookie,
  siteTenantId,
  verifyCustomerCode,
} from "@/modules/appointments/server";

export const POST = route(
  async (request) => {
    const tenantId = siteTenantId(request);
    const input = await parseJson(request, customerCodeVerifySchema);
    const session = await verifyCustomerCode(tenantId, input, customerCaller(request));
    const customer = await customerFromSession(tenantId, session.token);
    const response = Response.json({ data: { name: customer?.name ?? null } });
    response.headers.append("set-cookie", sessionCookie(request, session.token, session.expiresAt));
    response.headers.set("cache-control", "no-store");
    return response;
  },
  { name: "/api/public/customer/otp/verify" },
);
