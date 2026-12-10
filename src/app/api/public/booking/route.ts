// /api/public/booking (FR-APT-13, Task 7.11): the booking portal, no sign-in.
// Served on a business's own host only (<slug>.<platform> or its custom
// domain): the business is the one the proxy resolved from the host, never
// one named in the request. Anywhere else: 404.
//   GET   { data: { name, currency, branches: [{ id, name, address, phone,
//         timeZone, services: [{ id, name, description, category, durationMin,
//         price, staff: [{ id, name }] }] }] } }; 404 when the business takes
//         no online bookings
//   POST  { branchId, serviceId, staffId?, startAt, name, phone, email?, notes?,
//         idempotencyKey?, captchaToken? } → 201 { data: { id, status, startAt,
//         endAt, localStart, staffName } } (status "booked": the business
//         confirms it). 409 SLOT_UNAVAILABLE when the time was just taken,
//         429 RATE_LIMITED (Retry-After), 422 for the CAPTCHA.
import { parseJson, route } from "@/lib/http";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { AppError } from "@/lib/errors";
import { portalBookingSchema } from "@/modules/appointments";
import { bookOnline, getPortalBusiness } from "@/modules/appointments/server";

const CLOSED = "Online booking is not available here.";

function siteTenant(request: Request): string {
  const tenantId = request.headers.get(SITE_TENANT_HEADER);
  if (!tenantId) throw new AppError("NOT_FOUND", { message: CLOSED });
  return tenantId;
}

export const GET = route(
  async (request) => {
    const tenantId = siteTenant(request);
    const data = await getPortalBusiness(tenantId, requestMetaFromHeaders(request.headers));
    if (!data) throw new AppError("NOT_FOUND", { message: CLOSED });
    return { data };
  },
  { name: "/api/public/booking" },
);

export const POST = route(
  async (request) => {
    const tenantId = siteTenant(request);
    const input = await parseJson(request, portalBookingSchema);
    const data = await bookOnline(tenantId, input, requestMetaFromHeaders(request.headers));
    return Response.json({ data }, { status: 201 });
  },
  { name: "/api/public/booking" },
);
