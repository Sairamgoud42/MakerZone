import { describe, expect, it } from "vitest";

import { msg91Receiver } from "./msg91";

const TOKEN = "msg91-webhook-token-for-tests-10-4";
const NOW = Date.UTC(2026, 11, 24, 10, 0, 0);
const receiver = msg91Receiver({ token: TOKEN, now: () => NOW });
const at = (query = `token=${TOKEN}`) => new URL(`https://app.example/api/webhooks/sms?${query}`);
const json = new Headers({ "content-type": "application/json" });

const report = (status: string, desc: string, number = "919876543210") => ({
  date: "2026-12-24 15:20:00",
  number,
  status,
  desc,
});
const batch = (...reports: object[]) =>
  JSON.stringify([{ requestId: "3763646c3058373530393831", senderId: "MKRZNE", report: reports }]);

const parse = (body: string, headers = json) => receiver.parse(body, { headers, url: at() });

describe("msg91Receiver.verify", () => {
  it("accepts the URL's token, or the header's", () => {
    expect(receiver.verify("", { headers: json, url: at() })).toBe(true);
    const headers = new Headers({ "x-webhook-token": TOKEN });
    expect(receiver.verify("", { headers, url: at("") })).toBe(true);
  });

  it("refuses a wrong or missing token", () => {
    expect(receiver.verify("", { headers: json, url: at("token=nope") })).toBe(false);
    expect(receiver.verify("", { headers: json, url: at(`token=${TOKEN}x`) })).toBe(false);
    expect(receiver.verify("", { headers: json, url: at("") })).toBe(false);
  });
});

describe("msg91Receiver.parse", () => {
  it("reads delivered and not-delivered reports by the send's request id", () => {
    const events = parse(batch(report("1", "DELIVERED"), report("16", "Rejected", "919800000000")));
    expect(events).toEqual([
      {
        id: "3763646c3058373530393831:919876543210:1",
        type: "sms.delivered",
        occurredAt: new Date("2026-12-24T09:50:00.000Z"),
        change: {
          kind: "status",
          channel: "sms",
          messageId: "3763646c3058373530393831",
          status: "delivered",
          detail: null,
        },
        payload: { requestId: "3763646c3058373530393831", report: report("1", "DELIVERED") },
      },
      expect.objectContaining({
        id: "3763646c3058373530393831:919800000000:16",
        type: "sms.bounced",
        change: expect.objectContaining({ status: "bounced", detail: "Rejected (status 16)" }),
      }),
    ]);
  });

  it("goes by the words first, the status code when there are none", () => {
    const [ndnc, failed, undelivered] = parse(
      batch(report("9", "NDNC"), { number: "91", status: "2" }, report("1", "UNDELIVERED")),
    );
    expect(ndnc?.change).toMatchObject({ status: "bounced" });
    expect(failed?.change).toMatchObject({ status: "bounced", detail: "(status 2)" });
    expect(undelivered?.change).toMatchObject({ status: "bounced" });
  });

  it("leaves out reports that are still on their way", () => {
    expect(parse(batch(report("8", "Submitted"), report("25", "Awaited DLR")))).toEqual([]);
  });

  it("reads a form post's data field, and a single report object", () => {
    const form = new URLSearchParams({ data: batch(report("1", "Delivered")) }).toString();
    const formHeaders = new Headers({ "content-type": "application/x-www-form-urlencoded" });
    expect(parse(form, formHeaders)).toHaveLength(1);

    const single = JSON.stringify({ requestId: "abc123", mobile: "919876543210", status: "1" });
    expect(parse(single)[0]).toMatchObject({
      id: "abc123:919876543210:1",
      change: { messageId: "abc123", status: "delivered" },
    });
  });

  it("throws on a body that isn't a report", () => {
    expect(() => parse("<xml/>")).toThrow();
    expect(() => parse("[1, 2]")).toThrow("not an MSG91 delivery report");
  });
});
