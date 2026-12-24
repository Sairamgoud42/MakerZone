/**
 * Meta's WhatsApp Cloud API webhooks.
 *
 * Subscribing (GET): Meta sends hub.mode=subscribe, hub.verify_token (the
 * one typed in when subscribing) and hub.challenge, and expects the
 * challenge back.
 *
 * Events (POST), signed with the app secret:
 *   X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body>
 *   { object: "whatsapp_business_account", entry: [{ id, changes: [{ field: "messages", value: {
 *       metadata: { phone_number_id },
 *       statuses: [{ id: "wamid…", status: "delivered", timestamp: "1700000000", recipient_id,
 *                    errors: [{ code, title, message, error_data: { details } }] }],
 *       messages: [{ from: "919876543210", id, timestamp, type: "text", text: { body } }] } }] }] }
 *
 * Used: delivered, read and played (delivered); failed (not delivered); a
 * message that only says STOP (or unsubscribe, opt out), typed or tapped.
 * Left out: "sent" (we knew), any other message, other numbers' events.
 */
import { createHmac } from "node:crypto";

import { clip, fromUnixSeconds, isObject, list, sameSecret, text, type Body } from "./shared";
import type { DeliveryEvent, DeliveryStatus, DeliveryWebhookReceiver } from "./types";

const STATUSES: Readonly<Record<string, DeliveryStatus>> = {
  delivered: "delivered",
  read: "delivered",
  played: "delivered",
  failed: "bounced",
};

/** Whole messages that mean "stop messaging me". */
const STOP_WORDS = new Set([
  "stop",
  "stop all",
  "stopall",
  "unsubscribe",
  "opt out",
  "opt-out",
  "optout",
]);

/** Whether a message asks us to stop. */
export function isStopMessage(words: string): boolean {
  const normal = words
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/^[\s.!"'*_-]+|[\s.!"'*_-]+$/g, "");
  return STOP_WORDS.has(normal);
}

/** What the customer typed or tapped. */
function messageWords(message: Body): string | null {
  if (message.type === "text" && isObject(message.text)) return text(message.text.body);
  if (message.type === "button" && isObject(message.button)) {
    return text(message.button.text) ?? text(message.button.payload);
  }
  if (message.type === "interactive" && isObject(message.interactive)) {
    const reply = message.interactive.button_reply;
    return isObject(reply) ? text(reply.title) : null;
  }
  return null;
}

function failure(status: Body): string {
  const reasons = list(status.errors)
    .filter(isObject)
    .map((error) => {
      const details = isObject(error.error_data) ? text(error.error_data.details) : null;
      return [text(error.code), text(error.title), details ?? text(error.message)]
        .filter(Boolean)
        .join(" ");
    })
    .filter(Boolean);
  return clip(reasons.join("; ") || "failed");
}

/**
 * The challenge to answer a subscription check with, or null when it isn't
 * Meta (wrong token) or doesn't look like one.
 */
export function whatsAppChallenge(params: URLSearchParams, verifyToken: string): string | null {
  const challenge = params.get("hub.challenge");
  if (params.get("hub.mode") !== "subscribe" || !challenge) return null;
  if (!sameSecret(params.get("hub.verify_token") ?? "", verifyToken)) return null;
  return /^[A-Za-z0-9_-]{1,128}$/.test(challenge) ? challenge : null;
}

export interface WhatsAppReceiverConfig {
  /** The Meta app's secret: it signs every event. */
  appSecret: string;
  /** Only this number's events (WHATSAPP_PHONE_NUMBER_ID); null: every number's. */
  phoneNumberId: string | null;
  /** For tests. */
  now?: () => number;
}

export function whatsAppReceiver(config: WhatsAppReceiverConfig): DeliveryWebhookReceiver {
  const now = config.now ?? Date.now;

  return {
    provider: "whatsapp",

    verify(rawBody, { headers }) {
      const header = headers.get("x-hub-signature-256");
      if (!header?.startsWith("sha256=")) return false;
      const expected = createHmac("sha256", config.appSecret).update(rawBody).digest("hex");
      return sameSecret(header.slice("sha256=".length).toLowerCase(), expected);
    },

    parse(rawBody) {
      const body: unknown = JSON.parse(rawBody);
      if (
        !isObject(body) ||
        body.object !== "whatsapp_business_account" ||
        !Array.isArray(body.entry)
      ) {
        throw new Error("not a WhatsApp Business event");
      }

      const events: DeliveryEvent[] = [];
      const changes = body.entry.filter(isObject).flatMap((entry) => list(entry.changes));
      for (const change of changes.filter(isObject)) {
        if (change.field !== "messages" || !isObject(change.value)) continue;
        const value = change.value;
        const metadata = isObject(value.metadata) ? value.metadata : {};
        const phoneNumberId = text(metadata.phone_number_id);
        if (config.phoneNumberId && phoneNumberId !== config.phoneNumberId) continue;

        for (const status of list(value.statuses).filter(isObject)) {
          const name = text(status.status);
          const messageId = text(status.id);
          const mapped = name ? STATUSES[name] : undefined;
          if (!name || !messageId || !mapped) continue;
          events.push({
            id: `${messageId}:${name}`,
            type: `whatsapp.${name}`,
            occurredAt: fromUnixSeconds(status.timestamp) ?? new Date(now()),
            change: {
              kind: "status",
              channel: "whatsapp",
              messageId,
              status: mapped,
              detail: mapped === "bounced" ? failure(status) : null,
            },
            payload: { phone_number_id: phoneNumberId, status },
          });
        }

        for (const message of list(value.messages).filter(isObject)) {
          const id = text(message.id);
          const from = text(message.from);
          const words = messageWords(message);
          if (!id || !from || !/^[1-9][0-9]{6,14}$/.test(from) || !words) continue;
          if (!isStopMessage(words)) continue;
          events.push({
            id: `message:${id}`,
            type: "whatsapp.stop",
            occurredAt: fromUnixSeconds(message.timestamp) ?? new Date(now()),
            change: { kind: "opt_out", channel: "whatsapp", phone: `+${from}` },
            payload: { phone_number_id: phoneNumberId, message },
          });
        }
      }
      return events;
    },
  };
}
