// /api/public/customer/otp/send (FR-APT-14, Task 10.8): a sign-in code for
// the customer portal, to the phone number a customer booked with. On a
// business's own host only (see /api/public/booking).
//   POST  { phone, captchaToken? } → 202 { data: { sent: true } }, the same
//         for any number (only a customer's gets a code: by SMS, WhatsApp or
//         email). 429 RATE_LIMITED (Retry-After), 422 for the CAPTCHA.
import { parseJson, route } from "@/lib/http";
import { customerCodeRequestSchema } from "@/modules/appointments";
import { customerCaller, sendCustomerCode, siteTenantId } from "@/modules/appointments/server";

export const POST = route(
  async (request) => {
    const tenantId = siteTenantId(request);
    const input = await parseJson(request, customerCodeRequestSchema);
    await sendCustomerCode(tenantId, input, customerCaller(request));
    return Response.json({ data: { sent: true } }, { status: 202 });
  },
  { name: "/api/public/customer/otp/send" },
);
