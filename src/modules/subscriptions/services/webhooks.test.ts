import { beforeEach, describe, expect, it, vi } from "vitest";

/** public.webhook_events, in memory: unique per (provider, event_id). */
interface Row {
  id: string;
  provider: string;
  event_id: string;
  event_type: string;
  payload: unknown;
  status: string;
  attempts: number;
  last_error: string | null;
  processed_at: string | null;
}
const rows = vi.hoisted(() => new Map<string, Row>());

vi.mock("@/lib/supabase/admin", () => {
  const pick = (row: Row) => ({ id: row.id, status: row.status, attempts: row.attempts });
  return {
    getSupabaseAdminClient: () => ({
      from: () => ({
        upsert: (row: Omit<Row, "id" | "status" | "attempts" | "last_error" | "processed_at">) => ({
          select: async () => {
            const key = `${row.provider}:${row.event_id}`;
            if (rows.has(key)) return { data: [], error: null };
            const stored: Row = {
              ...row,
              id: `we-${rows.size + 1}`,
              status: "received",
              attempts: 0,
              last_error: null,
              processed_at: null,
            };
            rows.set(key, stored);
            return { data: [pick(stored)], error: null };
          },
        }),
        select: () => ({
          eq: (_c: string, provider: string) => ({
            eq: (_d: string, eventId: string) => ({
              single: async () => ({
                data: pick(rows.get(`${provider}:${eventId}`)!),
                error: null,
              }),
            }),
          }),
        }),
        update: (patch: Partial<Row>) => ({
          eq: async (_c: string, id: string) => {
            const row = [...rows.values()].find((r) => r.id === id)!;
            Object.assign(row, patch);
            return { error: null };
          },
        }),
      }),
    }),
  };
});

import { AppError } from "@/lib/errors";
import type { ProviderEvent, WebhookReceiver } from "@/services/payments";

import { handleWebhook, receiveRazorpayWebhook, type WebhookHandler } from "./webhooks";

/** A provider whose signature is the word "signed", and whose body is the event type. */
const receiver: WebhookReceiver = {
  provider: "razorpay",
  verify: (_body, headers) => headers.get("x-signature") === "signed",
  parse: (body, headers): ProviderEvent => {
    if (body === "garbage") throw new Error("not JSON");
    return {
      id: headers.get("x-event-id") ?? "evt",
      type: body,
      createdAt: new Date(Number(headers.get("x-created-at") ?? Date.now())),
      subscription: null,
      payment: null,
      payload: { event: body },
    };
  },
};
const signed = (eventId: string) => new Headers({ "x-signature": "signed", "x-event-id": eventId });
const row = (eventId: string) => rows.get(`razorpay:${eventId}`);

beforeEach(() => rows.clear());

describe("handleWebhook", () => {
  it("refuses a body the provider didn't sign, and stores nothing", async () => {
    const failure = handleWebhook(receiver, "subscription.charged", new Headers());
    await expect(failure).rejects.toBeInstanceOf(AppError);
    await expect(failure).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(rows.size).toBe(0);
  });

  it("refuses a signed body that isn't an event", async () => {
    await expect(handleWebhook(receiver, "garbage", signed("evt_0"))).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(rows.size).toBe(0);
  });

  it("refuses an event older than 72 hours (a replay), storing nothing", async () => {
    const headers = signed("evt_old");
    headers.set("x-created-at", String(Date.now() - 73 * 3_600_000));
    await expect(handleWebhook(receiver, "subscription.charged", headers)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "The webhook event is too old.",
    });
    expect(rows.size).toBe(0);

    headers.set("x-created-at", String(Date.now() - 23 * 3_600_000));
    await expect(handleWebhook(receiver, "x.y", headers, {})).resolves.toMatchObject({
      status: "ignored",
    });
  });

  it("stores an event without a handler and marks it ignored, once", async () => {
    await expect(handleWebhook(receiver, "payment.captured", signed("evt_1"), {})).resolves.toEqual(
      { eventId: "evt_1", type: "payment.captured", status: "ignored", duplicate: false },
    );
    expect(row("evt_1")).toMatchObject({
      event_type: "payment.captured",
      payload: { event: "payment.captured" },
      status: "ignored",
      attempts: 1,
    });

    await expect(handleWebhook(receiver, "payment.captured", signed("evt_1"), {})).resolves.toEqual(
      { eventId: "evt_1", type: "payment.captured", status: "ignored", duplicate: true },
    );
    expect(row("evt_1")!.attempts).toBe(1);
  });

  it("runs the event's handler once, however often it is delivered", async () => {
    const charged = vi.fn<WebhookHandler>(async () => {});
    const handlers = { "subscription.charged": charged };

    const first = await handleWebhook(receiver, "subscription.charged", signed("evt_2"), handlers);
    expect(first).toMatchObject({ status: "processed", duplicate: false });
    expect(charged).toHaveBeenCalledWith(expect.objectContaining({ id: "evt_2" }));
    expect(row("evt_2")).toMatchObject({ status: "processed", attempts: 1, last_error: null });
    expect(row("evt_2")!.processed_at).not.toBeNull();

    const again = await handleWebhook(receiver, "subscription.charged", signed("evt_2"), handlers);
    expect(again).toMatchObject({ status: "processed", duplicate: true });
    expect(charged).toHaveBeenCalledTimes(1);
  });

  it("marks an event ignored when its handler finds it isn't ours", async () => {
    const handlers = { "subscription.charged": vi.fn<WebhookHandler>(async () => "ignored") };
    await expect(
      handleWebhook(receiver, "subscription.charged", signed("evt_4"), handlers),
    ).resolves.toEqual({
      eventId: "evt_4",
      type: "subscription.charged",
      status: "ignored",
      duplicate: false,
    });
    expect(row("evt_4")).toMatchObject({ status: "ignored", attempts: 1 });
  });

  it("marks a failed event and answers 500, so the provider's retry runs it again", async () => {
    const charged = vi
      .fn<WebhookHandler>()
      .mockRejectedValueOnce(new Error("database busy"))
      .mockResolvedValueOnce(undefined);
    const handlers = { "subscription.charged": charged };

    await expect(
      handleWebhook(receiver, "subscription.charged", signed("evt_3"), handlers),
    ).rejects.toMatchObject({ code: "INTERNAL" });
    expect(row("evt_3")).toMatchObject({
      status: "failed",
      attempts: 1,
      last_error: "database busy",
      processed_at: null,
    });

    await expect(
      handleWebhook(receiver, "subscription.charged", signed("evt_3"), handlers),
    ).resolves.toMatchObject({ status: "processed", duplicate: false });
    expect(row("evt_3")).toMatchObject({ status: "processed", attempts: 2, last_error: null });
    expect(charged).toHaveBeenCalledTimes(2);
  });
});

describe("receiveRazorpayWebhook", () => {
  it("is off without RAZORPAY_WEBHOOK_SECRET", () => {
    expect(receiveRazorpayWebhook("{}", new Headers())).toBeNull();
  });
});
