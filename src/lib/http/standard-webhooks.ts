/**
 * Standard Webhooks signatures (standardwebhooks.com), as Supabase Auth hooks
 * and Svix (Resend's webhooks) send them:
 *
 *   webhook-id: msg_…             the message's id (the same on every retry)
 *   webhook-timestamp: 1700000000 unix seconds
 *   webhook-signature: v1,<base64> [v1,<base64> …]
 *
 * (Svix names them svix-id, svix-timestamp and svix-signature.) Each signature
 * is HMAC-SHA256 of "<id>.<timestamp>.<raw body>", keyed with the base64 after
 * "whsec_" in the secret (Supabase writes it "v1,whsec_…"). Messages more than
 * 5 minutes from now are refused (a replay).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** How far a signed timestamp may be from now. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export interface SignedWebhook {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

/** The three signature headers: webhook-… (the standard) or svix-…. */
export function signedWebhookHeaders(
  headers: Headers,
  prefix: "webhook" | "svix" = "webhook",
): SignedWebhook {
  return {
    id: headers.get(`${prefix}-id`),
    timestamp: headers.get(`${prefix}-timestamp`),
    signature: headers.get(`${prefix}-signature`),
  };
}

/**
 * The signing keys in a secret: "whsec_<base64>" or "v1,whsec_<base64>",
 * several separated by "|" (while one is rotated).
 */
export function webhookKeys(secret: string): Buffer[] {
  return secret
    .split("|")
    .map((part) =>
      Buffer.from(
        part
          .trim()
          .replace(/^v1,/, "")
          .replace(/^whsec_/, ""),
        "base64",
      ),
    )
    .filter((key) => key.length > 0);
}

/** Whether one of the signatures is one of the keys' over this body, sent recently. */
export function verifyWebhookSignature(
  rawBody: string,
  signed: SignedWebhook,
  keys: readonly Buffer[],
  now: number = Date.now(),
): boolean {
  const { id, timestamp, signature } = signed;
  if (!id || !timestamp || !signature || !/^[0-9]{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false;

  const given = signature.split(" ").flatMap((entry) => {
    const [version, value] = entry.split(",");
    return version === "v1" && value ? [Buffer.from(value, "base64")] : [];
  });
  const content = `${id}.${timestamp}.${rawBody}`;
  return keys.some((key) => {
    const expected = createHmac("sha256", key).update(content).digest();
    return given.some((g) => g.length === expected.length && timingSafeEqual(g, expected));
  });
}
