// /api/public/booking/slots (FR-APT-13, Task 7.11): free start times for the
// booking portal, no sign-in. On a business's own host only (see
// /api/public/booking).
//   GET  ?branchId=&serviceId=&date=2027-01-04&staffId=
//        { data: [{ startAt, localStart }] } by start, each time once; without
//        staffId, times when anyone who performs the service is free. The
//        online booking rules apply (lead time, window, the grid).
import { AppError } from "@/lib/errors";
import { parseQuery, route } from "@/lib/http";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { portalSlotsQuerySchema } from "@/modules/appointments";
import { findPortalSlots } from "@/modules/appointments/server";

export const GET = route(
  async (request) => {
    const tenantId = request.headers.get(SITE_TENANT_HEADER);
    if (!tenantId)
      throw new AppError("NOT_FOUND", { message: "Online booking is not available here." });
    const query = parseQuery(request, portalSlotsQuerySchema);
    const data = await findPortalSlots(tenantId, query, requestMetaFromHeaders(request.headers));
    return { data };
  },
  { name: "/api/public/booking/slots", quiet: true },
);
