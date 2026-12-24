// POST /api/webhooks/resend (Task 10.4): Resend's email delivery reports
// (delivered, bounced, failed, suppressed, complained). The Svix signature is
// checked on the raw body first; each report is stored once and applied once
// (see handleDeliveryWebhook).
//   200 { received: true, applied, ignored, duplicates }
//   401 bad signature · 422 not an event, or too large · 500 a report failed
//   (Resend retries non-2xx)
// Without RESEND_WEBHOOK_SECRET: 404.
import { AppError } from "@/lib/errors";
import { readRawBody, route } from "@/lib/http";
import { receiveDeliveryWebhook } from "@/modules/notifications/server";

/** Resend's events are a few KB. */
const MAX_BODY_BYTES = 256 * 1024;

export const POST = route(
  async (request) => {
    const rawBody = await readRawBody(request, MAX_BODY_BYTES);
    const received = receiveDeliveryWebhook("resend", rawBody, {
      headers: request.headers,
      url: new URL(request.url),
    });
    if (!received) throw new AppError("NOT_FOUND");
    return { received: true, ...(await received) };
  },
  { name: "/api/webhooks/resend" },
);
