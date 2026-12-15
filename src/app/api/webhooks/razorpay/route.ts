// POST /api/webhooks/razorpay (§16.3): Razorpay's events for platform
// subscriptions. The signature is checked on the raw body before anything
// else; each event is stored once and handled once (see handleWebhook).
//   200 { received: true, duplicate }: handled, ignored or seen before
//   401 bad signature · 422 not an event, or too large · 500 handling failed
//   (Razorpay retries non-2xx for 24 hours)
// Without RAZORPAY_WEBHOOK_SECRET: 404.
import { AppError } from "@/lib/errors";
import { route } from "@/lib/http";
import { receiveRazorpayWebhook } from "@/modules/subscriptions/server";

/** Razorpay's events are a few KB; anything far larger isn't one. */
const MAX_BODY_BYTES = 256 * 1024;

async function rawBody(request: Request): Promise<string> {
  const tooLarge = () =>
    new AppError("VALIDATION_FAILED", { message: "The webhook body is too large." });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw tooLarge();
  return body;
}

export const POST = route(
  async (request) => {
    const received = receiveRazorpayWebhook(await rawBody(request), request.headers);
    if (!received) throw new AppError("NOT_FOUND");
    const outcome = await received;
    return { received: true, duplicate: outcome.duplicate };
  },
  { name: "/api/webhooks/razorpay" },
);
