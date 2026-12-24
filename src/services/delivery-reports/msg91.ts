/**
 * MSG91's delivery reports (SMS), pushed to the URL set in MSG91 (Panel →
 * SMS → Webhook). MSG91 doesn't sign them, so the URL carries a long random
 * token, compared in constant time: /api/webhooks/sms?token=<MSG91_WEBHOOK_TOKEN>
 * (or the x-webhook-token header, where MSG91 lets one be set).
 *
 * The report, as JSON or as a form field "data" holding that JSON:
 *   [{ requestId, senderId, report: [{ number: "919876543210", status: "1", desc: "DELIVERED",
 *      date: "2026-12-24 10:00:00" }] }]
 * A single report object ({ requestId, number|mobile, status, desc }) is
 * read too. requestId is the id the send returned (provider_message_id).
 *
 * ❓ MSG91's documentation could not be read while this was written (its site
 * renders nothing to tools), so the field names and status codes follow its
 * long-standing report format; check them against a real report before
 * relying on SMS delivery statuses (README, Task 10.4).
 *
 * Used: delivered (status 1, DELIVERED); not delivered (failed, rejected,
 * NDNC, blocked, expired: 2, 9, 16, 17). Anything else (submitted, awaiting
 * a report) is left out.
 */
import { clip, isObject, list, sameSecret, text, type Body } from "./shared";
import type { DeliveryEvent, DeliveryStatus, DeliveryWebhookReceiver } from "./types";

const DELIVERED_CODES = new Set(["1"]);
const BOUNCED_CODES = new Set(["2", "9", "16", "17"]);

function statusOf(code: string | null, description: string | null): DeliveryStatus | null {
  const words = description?.toLowerCase() ?? "";
  if (/\bundeliv/.test(words)) return "bounced";
  if (/^(delivered|delivrd)$/.test(words)) return "delivered";
  if (/fail|reject|ndnc|dnd|block|expire|invalid/.test(words)) return "bounced";
  if (code && DELIVERED_CODES.has(code)) return "delivered";
  if (code && BOUNCED_CODES.has(code)) return "bounced";
  return null;
}

/** "2026-12-24 10:00:00" (India time) → a Date; null when it isn't one. */
function reportDate(value: unknown): Date | null {
  const raw = text(value);
  if (!raw || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)) return null;
  const date = new Date(`${raw.replace(" ", "T")}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function bodyOf(rawBody: string, contentType: string): unknown {
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = new URLSearchParams(rawBody);
    const data = form.get("data");
    return data ? JSON.parse(data) : Object.fromEntries(form);
  }
  return JSON.parse(rawBody);
}

export interface Msg91ReceiverConfig {
  /** MSG91_WEBHOOK_TOKEN */
  token: string;
  /** For tests. */
  now?: () => number;
}

export function msg91Receiver(config: Msg91ReceiverConfig): DeliveryWebhookReceiver {
  const now = config.now ?? Date.now;

  return {
    provider: "sms",

    verify(_rawBody, { headers, url }) {
      const given = headers.get("x-webhook-token") ?? url.searchParams.get("token");
      return given !== null && sameSecret(given, config.token);
    },

    parse(rawBody, { headers }) {
      const body = bodyOf(rawBody, headers.get("content-type") ?? "");
      const items = Array.isArray(body)
        ? body
        : isObject(body) && Array.isArray(body.data)
          ? body.data
          : [body];
      if (!items.some(isObject)) throw new Error("not an MSG91 delivery report");

      const events: DeliveryEvent[] = [];
      for (const item of items.filter(isObject)) {
        const requestId = text(item.requestId) ?? text(item.request_id) ?? text(item.requestID);
        if (!requestId) continue;
        const reports: Body[] = Array.isArray(item.report)
          ? list(item.report).filter(isObject)
          : [item];
        for (const report of reports) {
          const code = text(report.status);
          const description = text(report.desc) ?? text(report.description);
          const status = statusOf(code, description);
          if (!status) continue;
          const number = text(report.number) ?? text(report.mobile) ?? text(report.telNum) ?? "";
          events.push({
            id: `${requestId}:${number}:${code ?? description ?? status}`,
            type: `sms.${status}`,
            occurredAt: reportDate(report.date) ?? new Date(now()),
            change: {
              kind: "status",
              channel: "sms",
              messageId: requestId,
              status,
              detail:
                status === "bounced"
                  ? clip(
                      [description, code && `(status ${code})`].filter(Boolean).join(" ") ||
                        "failed",
                    )
                  : null,
            },
            payload: { requestId, report },
          });
        }
      }
      return events;
    },
  };
}
