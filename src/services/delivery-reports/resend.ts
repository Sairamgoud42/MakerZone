/**
 * Resend's webhooks (email), signed the Svix way:
 *
 *   svix-id: msg_…             the event's id (the same on every retry)
 *   svix-timestamp: 1700000000 unix seconds
 *   svix-signature: v1,<base64> [v1,<base64> …]
 *
 * Each signature is HMAC-SHA256, keyed with the base64 after "whsec_" in the
 * endpoint's signing secret, of "<id>.<timestamp>.<raw body>". Bodies more
 * than 5 minutes from now are refused (a replay).
 *
 *   { type: "email.bounced", created_at, data: { email_id, to, bounce: { type, subType, message } } }
 *
 * Used: email.delivered; email.bounced, email.failed and email.suppressed
 * (not delivered); email.complained (marked as spam). The rest are left out.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { clip, isObject, text, type Body } from "./shared";
import type { DeliveryEvent, DeliveryStatus, DeliveryWebhookReceiver } from "./types";

/** How far a signed timestamp may be from now. */
export const RESEND_TOLERANCE_SECONDS = 5 * 60;

const STATUSES: Readonly<Record<string, DeliveryStatus>> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.failed": "bounced",
  "email.suppressed": "bounced",
  "email.complained": "complained",
};

export interface ResendReceiverConfig {
  /** The endpoint's signing secret, whsec_… */
  secret: string;
  /** For tests. */
  now?: () => number;
}

function reason(type: string, data: Body): string | null {
  if (type === "email.bounced" && isObject(data.bounce)) {
    const kind = [text(data.bounce.type), text(data.bounce.subType)].filter(Boolean).join(" / ");
    const message = text(data.bounce.message);
    return clip([kind, message].filter(Boolean).join(": ")) || null;
  }
  if (type === "email.failed" && isObject(data.failed)) {
    const why = text(data.failed.reason);
    return why ? clip(`failed: ${why}`) : "failed";
  }
  if (type === "email.suppressed") return "suppressed: the address is on Resend's suppression list";
  return null;
}

export function resendReceiver(config: ResendReceiverConfig): DeliveryWebhookReceiver {
  const key = Buffer.from(config.secret.replace(/^whsec_/, ""), "base64");
  const now = config.now ?? Date.now;

  return {
    provider: "resend",

    verify(rawBody, { headers }) {
      const id = headers.get("svix-id");
      const timestamp = headers.get("svix-timestamp");
      const signatures = headers.get("svix-signature");
      if (!id || !timestamp || !signatures || !/^[0-9]{1,12}$/.test(timestamp)) return false;
      if (Math.abs(now() / 1000 - Number(timestamp)) > RESEND_TOLERANCE_SECONDS) return false;

      const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest();
      return signatures.split(" ").some((entry) => {
        const [version, value] = entry.split(",");
        if (version !== "v1" || !value) return false;
        const given = Buffer.from(value, "base64");
        return given.length === expected.length && timingSafeEqual(given, expected);
      });
    },

    parse(rawBody, { headers }) {
      const body: unknown = JSON.parse(rawBody);
      const id = headers.get("svix-id");
      if (!isObject(body) || typeof body.type !== "string" || !isObject(body.data) || !id) {
        throw new Error("not a Resend event");
      }
      const status = STATUSES[body.type];
      const messageId = text(body.data.email_id);
      if (!status || !messageId) return [];

      const at = text(body.created_at);
      const occurredAt = at && !Number.isNaN(Date.parse(at)) ? new Date(at) : new Date(now());
      const event: DeliveryEvent = {
        id,
        type: body.type,
        occurredAt,
        change: {
          kind: "status",
          channel: "email",
          messageId,
          status,
          detail: reason(body.type, body.data),
        },
        payload: body,
      };
      return [event];
    },
  };
}
