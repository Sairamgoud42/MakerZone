import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  signedWebhookHeaders,
  verifyWebhookSignature,
  webhookKeys,
  type SignedWebhook,
} from "./standard-webhooks";

const KEY = Buffer.from("a supabase hook signing key");
const OTHER = Buffer.from("the previous signing key");
const SECRET = `v1,whsec_${KEY.toString("base64")}`;
const NOW = 1_800_000_000_000;
const body = '{"user":{"id":"u-1"}}';

function sign(key: Buffer, id = "msg_1", timestamp = String(NOW / 1000), raw = body) {
  return createHmac("sha256", key).update(`${id}.${timestamp}.${raw}`).digest("base64");
}

function signed(overrides: Partial<SignedWebhook> = {}): SignedWebhook {
  return {
    id: "msg_1",
    timestamp: String(NOW / 1000),
    signature: `v1,${sign(KEY)}`,
    ...overrides,
  };
}

describe("webhookKeys", () => {
  it("reads Supabase's v1,whsec_ secrets, Svix's whsec_ ones, and several while rotating", () => {
    expect(webhookKeys(SECRET)).toEqual([KEY]);
    expect(webhookKeys(`whsec_${KEY.toString("base64")}`)).toEqual([KEY]);
    expect(webhookKeys(`${SECRET}|v1,whsec_${OTHER.toString("base64")}`)).toEqual([KEY, OTHER]);
    expect(webhookKeys("v1,whsec_")).toEqual([]);
  });
});

describe("signedWebhookHeaders", () => {
  it("reads the standard headers, or Svix's", () => {
    const headers = new Headers({
      "webhook-id": "msg_1",
      "webhook-timestamp": "1",
      "webhook-signature": "v1,x",
      "svix-id": "msg_2",
    });
    expect(signedWebhookHeaders(headers)).toEqual({
      id: "msg_1",
      timestamp: "1",
      signature: "v1,x",
    });
    expect(signedWebhookHeaders(headers, "svix")).toEqual({
      id: "msg_2",
      timestamp: null,
      signature: null,
    });
  });
});

describe("verifyWebhookSignature", () => {
  it("accepts the body as signed with one of the keys", () => {
    expect(verifyWebhookSignature(body, signed(), [KEY], NOW)).toBe(true);
    expect(verifyWebhookSignature(body, signed(), [OTHER, KEY], NOW)).toBe(true);
    // One of several signatures (the sender is rotating too).
    const several = signed({ signature: `v1,${sign(OTHER)} v1,${sign(KEY)}` });
    expect(verifyWebhookSignature(body, several, [KEY], NOW)).toBe(true);
  });

  it("refuses another key, another body, another id or another version", () => {
    expect(verifyWebhookSignature(body, signed(), [OTHER], NOW)).toBe(false);
    expect(verifyWebhookSignature(`${body} `, signed(), [KEY], NOW)).toBe(false);
    expect(verifyWebhookSignature(body, signed({ id: "msg_2" }), [KEY], NOW)).toBe(false);
    expect(verifyWebhookSignature(body, signed({ signature: `v2,${sign(KEY)}` }), [KEY], NOW)).toBe(
      false,
    );
    expect(verifyWebhookSignature(body, signed(), [], NOW)).toBe(false);
  });

  it("refuses missing headers and malformed timestamps", () => {
    for (const missing of ["id", "timestamp", "signature"] as const) {
      expect(verifyWebhookSignature(body, signed({ [missing]: null }), [KEY], NOW)).toBe(false);
    }
    expect(verifyWebhookSignature(body, signed({ timestamp: "1.8e9" }), [KEY], NOW)).toBe(false);
    expect(verifyWebhookSignature(body, signed({ signature: "v1," }), [KEY], NOW)).toBe(false);
  });

  it("refuses messages more than 5 minutes from now (a replay)", () => {
    const at = (seconds: number) => {
      const timestamp = String(NOW / 1000 + seconds);
      return signed({ timestamp, signature: `v1,${sign(KEY, "msg_1", timestamp)}` });
    };
    expect(verifyWebhookSignature(body, at(-300), [KEY], NOW)).toBe(true);
    expect(verifyWebhookSignature(body, at(-301), [KEY], NOW)).toBe(false);
    expect(verifyWebhookSignature(body, at(301), [KEY], NOW)).toBe(false);
  });
});
