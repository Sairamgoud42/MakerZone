// /api/public/booking/{id}/deposit (FR-APT-16, Task 10.6): after Razorpay
// Checkout, the booking portal asks whether the deposit was paid. On a
// business's own host only (see /api/public/booking). The answer comes from
// Razorpay, never from the browser.
//   POST  (no body) → { data: { id, status, startAt, endAt, localStart,
//         staffName, deposit: { id, amount, currency, status, expiresAt },
//         checkout } }; checkout (to pay again) while the deposit is pending.
//         404 for a booking not made online here, 429 RATE_LIMITED.
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseParams, route } from "@/lib/http";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { checkDeposit } from "@/modules/appointments/server";

const paramsSchema = z.object({ id: z.uuid({ error: "Booking not found." }) });
type Context = RouteContext<"/api/public/booking/[id]/deposit">;

export const POST = route(
  async (request, context: Context) => {
    const tenantId = request.headers.get(SITE_TENANT_HEADER);
    if (!tenantId) {
      throw new AppError("NOT_FOUND", { message: "Online booking is not available here." });
    }
    const { id } = await parseParams(context.params, paramsSchema);
    const data = await checkDeposit(tenantId, id, requestMetaFromHeaders(request.headers));
    return { data };
  },
  { name: "/api/public/booking/[id]/deposit" },
);
