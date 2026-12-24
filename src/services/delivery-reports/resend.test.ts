import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { RESEND_TOLERANCE_SECONDS, resendReceiver } from "./resend";

const KEY = Buffer.from("resend-test-signing-key-10-4");
const SECRET = `whsec_${KEY.toString("base64")}`;
const NOW = Date.UTC(2026, 11, 24, 10, 0, 0);
const url = new URL("https://app.example/api/webhooks/resend");

function signed(body: string, options: { id?: string; at?: number; key?: Buffer } = {}) {
  const id = options.id ?? "msg_2abc";
  const timestamp = String(Math.floor((options.at ?? NOW) / 1000));
  const signature = createHmac("sha256", options.key ?? KEY)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return new Headers({
    "svix-id": id,
    "svix-timestamp": timestamp,
    "svix-signature": `v1,${signature}`,
  });
}

const receiver = resendReceiver({ secret: SECRET, now: () => NOW });

const event = (type: string, data: Record<string, unknown> = {}) =>
  JSON.stringify({
    type,
    created_at: "2026-12-24T09:59:00.000Z",
    data: { email_id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c", to: ["a@example.com"], ...data },
  });

describe("resendReceiver.verify", () => {
  const body = event("email.delivered");

  it("accepts Resend's signature", () => {
    expect(receiver.verify(body, { headers: signed(body), url })).toBe(true);
  });

  it("accepts any of several signatures (a rotated secret)", () => {
    const headers = signed(body);
    headers.set("svix-signature", `v1,bm90IGl0 ${headers.get("svix-signature")}`);
    expect(receiver.verify(body, { headers, url })).toBe(true);
  });

  it("refuses a changed body, another key, or no signature", () => {
    expect(receiver.verify(`${body} `, { headers: signed(body), url })).toBe(false);
    expect(receiver.verify(body, { headers: signed(body, { key: Buffer.from("x") }), url })).toBe(
      false,
    );
    expect(receiver.verify(body, { headers: new Headers(), url })).toBe(false);
  });

  it("refuses a signature from more than five minutes away (a replay)", () => {
    const late = NOW - (RESEND_TOLERANCE_SECONDS + 1) * 1000;
    expect(receiver.verify(body, { headers: signed(body, { at: late }), url })).toBe(false);
    const early = NOW - (RESEND_TOLERANCE_SECONDS - 5) * 1000;
    expect(receiver.verify(body, { headers: signed(body, { at: early }), url })).toBe(true);
  });
});

describe("resendReceiver.parse", () => {
  const parse = (body: string) => receiver.parse(body, { headers: signed(body), url });

  it("reads a delivery, keyed by the svix id", () => {
    expect(parse(event("email.delivered"))).toEqual([
      {
        id: "msg_2abc",
        type: "email.delivered",
        occurredAt: new Date("2026-12-24T09:59:00.000Z"),
        change: {
          kind: "status",
          channel: "email",
          messageId: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c",
          status: "delivered",
          detail: null,
        },
        payload: JSON.parse(event("email.delivered")),
      },
    ]);
  });

  it("reads bounces, failures and suppressions as not delivered, with the reason", () => {
    const [bounce] = parse(
      event("email.bounced", {
        bounce: { type: "Permanent", subType: "General", message: "The mailbox does not exist." },
      }),
    );
    expect(bounce?.change).toMatchObject({
      status: "bounced",
      detail: "Permanent / General: The mailbox does not exist.",
    });
    const [failed] = parse(event("email.failed", { failed: { reason: "reached_daily_quota" } }));
    expect(failed?.change).toMatchObject({
      status: "bounced",
      detail: "failed: reached_daily_quota",
    });
    const [suppressed] = parse(event("email.suppressed"));
    expect(suppressed?.change).toMatchObject({ status: "bounced" });
  });

  it("reads a spam complaint", () => {
    expect(parse(event("email.complained"))[0]?.change).toMatchObject({ status: "complained" });
  });

  it("leaves out the events it doesn't use", () => {
    expect(parse(event("email.sent"))).toEqual([]);
    expect(parse(event("email.opened"))).toEqual([]);
    expect(parse(JSON.stringify({ type: "domain.updated", data: { id: "d_1" } }))).toEqual([]);
  });

  it("throws on a body that isn't an event", () => {
    expect(() => parse("not json")).toThrow();
    expect(() => parse(JSON.stringify({ hello: "world" }))).toThrow("not a Resend event");
  });
});
