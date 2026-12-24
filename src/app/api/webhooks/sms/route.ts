// POST /api/webhooks/sms?token=… (Task 10.4): MSG91's SMS delivery reports.
// MSG91 doesn't sign them: the URL's token (MSG91_WEBHOOK_TOKEN) is checked
// first; each report is stored once and applied once (see
// handleDeliveryWebhook).
//   200 { received: true, applied, ignored, duplicates }
//   401 wrong token · 422 not a report, or too large · 500 a report failed
// Without MSG91_WEBHOOK_TOKEN: 404.
import { AppError } from "@/lib/errors";
import { readRawBody, route } from "@/lib/http";
import { receiveDeliveryWebhook } from "@/modules/notifications/server";

/** A batch of reports. */
const MAX_BODY_BYTES = 1024 * 1024;

export const POST = route(
  async (request) => {
    const rawBody = await readRawBody(request, MAX_BODY_BYTES);
    const received = receiveDeliveryWebhook("sms", rawBody, {
      headers: request.headers,
      url: new URL(request.url),
    });
    if (!received) throw new AppError("NOT_FOUND");
    return { received: true, ...(await received) };
  },
  { name: "/api/webhooks/sms" },
);
