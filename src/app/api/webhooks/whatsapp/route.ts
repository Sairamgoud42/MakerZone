// /api/webhooks/whatsapp (Task 10.4): Meta's WhatsApp Cloud API webhook.
//
// GET: Meta's subscription check (hub.mode, hub.verify_token, hub.challenge):
//   200 the challenge, as text · 403 wrong verify token
// POST: message statuses (delivered, read, failed) and replies; a reply of
// STOP withdraws the sender's WhatsApp consent. The X-Hub-Signature-256 is
// checked on the raw body first; each report is stored once and applied once
// (see handleDeliveryWebhook).
//   200 { received: true, applied, ignored, duplicates }
//   401 bad signature · 422 not an event, or too large · 500 a report failed
//   (Meta retries non-2xx)
// Without WHATSAPP_APP_SECRET and WHATSAPP_WEBHOOK_VERIFY_TOKEN: 404.
import { AppError } from "@/lib/errors";
import { readRawBody, route } from "@/lib/http";
import { answerWhatsAppSubscription, receiveDeliveryWebhook } from "@/modules/notifications/server";

/** Meta batches statuses; a batch stays well under this. */
const MAX_BODY_BYTES = 1024 * 1024;

export const GET = route(
  (request) => {
    const challenge = answerWhatsAppSubscription(new URL(request.url).searchParams);
    if (challenge === undefined) throw new AppError("NOT_FOUND");
    if (challenge === null) {
      throw new AppError("FORBIDDEN", { message: "The verify token does not match." });
    }
    return new Response(challenge, { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
  { name: "/api/webhooks/whatsapp" },
);

export const POST = route(
  async (request) => {
    const rawBody = await readRawBody(request, MAX_BODY_BYTES);
    const received = receiveDeliveryWebhook("whatsapp", rawBody, {
      headers: request.headers,
      url: new URL(request.url),
    });
    if (!received) throw new AppError("NOT_FOUND");
    return { received: true, ...(await received) };
  },
  { name: "/api/webhooks/whatsapp" },
);
