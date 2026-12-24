import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { isStopMessage, whatsAppChallenge, whatsAppReceiver } from "./whatsapp";

const APP_SECRET = "meta-app-secret-for-tests-10-4";
const NUMBER_ID = "106540352242922";
const NOW = Date.UTC(2026, 11, 24, 10, 0, 0);
const url = new URL("https://app.example/api/webhooks/whatsapp");
const receiver = whatsAppReceiver({
  appSecret: APP_SECRET,
  phoneNumberId: NUMBER_ID,
  now: () => NOW,
});

const sign = (body: string, secret = APP_SECRET) =>
  new Headers({
    "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  });

function webhook(value: Record<string, unknown>, phoneNumberId = NUMBER_ID) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "102290129340398",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550783881", phone_number_id: phoneNumberId },
              ...value,
            },
          },
        ],
      },
    ],
  });
}

const status = (name: string, extra: Record<string, unknown> = {}) => ({
  id: "wamid.HBgLMTY1MDM4Nzk0MzkVAgARGBJDQjZCMzlEQUE4OTJBMTE4RTUA",
  status: name,
  timestamp: "1766570340",
  recipient_id: "919876543210",
  ...extra,
});

const text = (body: string, from = "919876543210") => ({
  from,
  id: "wamid.inbound-1",
  timestamp: "1766570400",
  type: "text",
  text: { body },
});

const parse = (body: string) => receiver.parse(body, { headers: sign(body), url });

describe("whatsAppReceiver.verify", () => {
  const body = webhook({ statuses: [status("delivered")] });

  it("accepts Meta's signature, in either case", () => {
    expect(receiver.verify(body, { headers: sign(body), url })).toBe(true);
    const upper = new Headers({
      "x-hub-signature-256": sign(body)
        .get("x-hub-signature-256")!
        .toUpperCase()
        .replace("SHA256=", "sha256="),
    });
    expect(receiver.verify(body, { headers: upper, url })).toBe(true);
  });

  it("refuses a changed body, another app's secret, or no signature", () => {
    expect(receiver.verify(`${body} `, { headers: sign(body), url })).toBe(false);
    expect(receiver.verify(body, { headers: sign(body, "another-app-secret"), url })).toBe(false);
    expect(receiver.verify(body, { headers: new Headers(), url })).toBe(false);
  });
});

describe("whatsAppReceiver.parse", () => {
  it("reads delivered, read and played as delivered; failed as not delivered, with why", () => {
    const events = parse(
      webhook({
        statuses: [
          status("delivered"),
          status("read"),
          status("failed", {
            errors: [
              {
                code: 131049,
                title: "This message was not delivered to maintain healthy ecosystem engagement.",
                message: "This message was not delivered to maintain healthy ecosystem engagement.",
                error_data: { details: "In order to maintain a healthy ecosystem engagement…" },
              },
            ],
          }),
        ],
      }),
    );
    expect(events.map((e) => [e.id.split(":")[1], e.type, e.change])).toEqual([
      [
        "delivered",
        "whatsapp.delivered",
        expect.objectContaining({ kind: "status", channel: "whatsapp", status: "delivered" }),
      ],
      ["read", "whatsapp.read", expect.objectContaining({ status: "delivered", detail: null })],
      [
        "failed",
        "whatsapp.failed",
        expect.objectContaining({
          status: "bounced",
          detail: expect.stringMatching(/^131049 This message was not delivered/),
        }),
      ],
    ]);
    expect(events[0]?.occurredAt).toEqual(new Date(1766570340 * 1000));
    expect(events[0]?.change).toMatchObject({ messageId: status("x").id });
  });

  it("leaves out sent (we knew) and other numbers' events", () => {
    expect(parse(webhook({ statuses: [status("sent")] }))).toEqual([]);
    expect(parse(webhook({ statuses: [status("delivered")] }, "999999999999999"))).toEqual([]);
  });

  it("reads a STOP reply as an opt-out of the sender's number", () => {
    const [stop] = parse(webhook({ messages: [text("  Stop. ")] }));
    expect(stop).toMatchObject({
      id: "message:wamid.inbound-1",
      type: "whatsapp.stop",
      change: { kind: "opt_out", channel: "whatsapp", phone: "+919876543210" },
    });
    const button = {
      from: "919876543210",
      id: "wamid.inbound-2",
      timestamp: "1766570400",
      type: "button",
      button: { text: "Unsubscribe", payload: "unsubscribe" },
    };
    expect(parse(webhook({ messages: [button] }))[0]?.change).toMatchObject({ kind: "opt_out" });
  });

  it("leaves out ordinary replies", () => {
    expect(parse(webhook({ messages: [text("Please stop by at 5")] }))).toEqual([]);
    expect(parse(webhook({ messages: [text("Cancel my appointment")] }))).toEqual([]);
    expect(
      parse(webhook({ messages: [{ ...text("x"), type: "image", text: undefined }] })),
    ).toEqual([]);
  });

  it("throws on a body that isn't a WhatsApp Business event", () => {
    expect(() => parse("{")).toThrow();
    expect(() => parse(JSON.stringify({ object: "page", entry: [] }))).toThrow(
      "not a WhatsApp Business event",
    );
  });
});

describe("isStopMessage", () => {
  it("is the whole message, any case, give or take punctuation", () => {
    for (const words of ["STOP", "stop!", "Stop all", "unsubscribe", "Opt out", "opt-out"]) {
      expect(isStopMessage(words), words).toBe(true);
    }
    for (const words of ["stop it now", "don't stop", "stopped", "cancel", ""]) {
      expect(isStopMessage(words), words).toBe(false);
    }
  });
});

describe("whatsAppChallenge", () => {
  const params = (token: string, mode = "subscribe") =>
    new URLSearchParams({
      "hub.mode": mode,
      "hub.verify_token": token,
      "hub.challenge": "1158201444",
    });

  it("answers Meta's check with the challenge when the token matches", () => {
    expect(whatsAppChallenge(params("verify-token-10-4-abc"), "verify-token-10-4-abc")).toBe(
      "1158201444",
    );
  });

  it("refuses a wrong token, another mode, or a challenge that isn't one", () => {
    expect(whatsAppChallenge(params("wrong"), "verify-token-10-4-abc")).toBeNull();
    expect(
      whatsAppChallenge(params("verify-token-10-4-abc", "unsubscribe"), "verify-token-10-4-abc"),
    ).toBeNull();
    const html = params("verify-token-10-4-abc");
    html.set("hub.challenge", "<script>alert(1)</script>");
    expect(whatsAppChallenge(html, "verify-token-10-4-abc")).toBeNull();
  });
});
