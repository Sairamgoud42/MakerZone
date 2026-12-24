// POST /api/webhooks/razorpay (§16.3): Razorpay's events for platform
// subscriptions. The signature is checked on the raw body before anything
// else; each event is stored once and handled once (see handleWebhook).
//   200 { received: true, duplicate }: handled, ignored or seen before
//   401 bad signature · 422 not an event, or too large · 500 handling failed
//   (Razorpay retries non-2xx for 24 hours)
// Without RAZORPAY_WEBHOOK_SECRET: 404.
import { AppError } from "@/lib/errors";
import { readRawBody, route } from "@/lib/http";
import { receiveRazorpayWebhook } from "@/modules/subscriptions/server";

/** Razorpay's events are a few KB; anything far larger isn't one. */
const MAX_BODY_BYTES = 256 * 1024;

export const POST = route(
  async (request) => {
    const received = receiveRazorpayWebhook(
      await readRawBody(request, MAX_BODY_BYTES),
      request.headers,
    );
    if (!received) throw new AppError("NOT_FOUND");
    const outcome = await received;
    return { received: true, duplicate: outcome.duplicate };
  },
  { name: "/api/webhooks/razorpay" },
);
