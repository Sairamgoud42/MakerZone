import { beforeEach, describe, expect, it, vi } from "vitest";

/** public.webhook_events, in memory: unique per (provider, event_id); and the two RPCs. */
interface Row {
  id: string;
  provider: string;
  event_id: string;
  status: string;
  attempts: number;
  last_error: string | null;
}
const { rows, rpc } = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock("@/lib/supabase/admin", () => {
  const pick = (row: Row) => ({ id: row.id, status: row.status, attempts: row.attempts });
  return {
    getSupabaseAdminClient: () => ({
      rpc,
      from: () => ({
        upsert: (row: { provider: string; event_id: string }) => ({
          select: async () => {
            const key = `${row.provider}:${row.event_id}`;
            if (rows.has(key)) return { data: [], error: null };
            const stored: Row = {
              ...row,
              id: `we-${rows.size + 1}`,
              status: "received",
              attempts: 0,
              last_error: null,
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
            Object.assign(
              [...rows.values()].find((r) => r.id === id)!,
              patch,
            );
            return { error: null };
          },
        }),
      }),
    }),
  };
});

import { AppError } from "@/lib/errors";
import type { DeliveryEvent, DeliveryWebhookReceiver } from "@/services/delivery-reports";

import {
  MAX_REPORT_AGE_HOURS,
  NOT_FOUND_RETRY_MINUTES,
  handleDeliveryWebhook,
} from "./delivery-webhooks";

const NOW = Date.UTC(2026, 11, 24, 10, 0, 0);
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000);

const delivered = (id: string, messageId: string, at = minutesAgo(1)): DeliveryEvent => ({
  id,
  type: "email.delivered",
  occurredAt: at,
  change: { kind: "status", channel: "email", messageId, status: "delivered", detail: null },
  payload: { id },
});

const stop: DeliveryEvent = {
  id: "message:wamid.1",
  type: "whatsapp.stop",
  occurredAt: minutesAgo(1),
  change: { kind: "opt_out", channel: "whatsapp", phone: "+919876543210" },
  payload: {},
};

/** A provider whose signature is the word "signed" and whose body lists the events. */
const receiver = (events: DeliveryEvent[]): DeliveryWebhookReceiver => ({
  provider: "resend",
  verify: (_body, { headers }) => headers.get("x-signature") === "signed",
  parse: (body) => {
    if (body === "garbage") throw new Error("not JSON");
    return events;
  },
});

const request = (signature = "signed") => ({
  headers: new Headers({ "x-signature": signature }),
  url: new URL("https://app.example/api/webhooks/resend"),
});

const answer = (result: unknown) => ({ data: result, error: null });

beforeEach(() => {
  rows.clear();
  rpc.mockReset();
});

describe("handleDeliveryWebhook", () => {
  it("refuses an unsigned delivery and stores nothing", async () => {
    await expect(
      handleDeliveryWebhook(receiver([delivered("e1", "m1")]), "{}", request("forged"), NOW),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(rows.size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a body that isn't the provider's", async () => {
    await expect(
      handleDeliveryWebhook(receiver([]), "garbage", request(), NOW),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("applies each report once, by the provider's id for the message", async () => {
    rpc.mockResolvedValue(answer("delivered"));
    const events = [delivered("e1", "m1"), delivered("e2", "m2")];

    const first = await handleDeliveryWebhook(receiver(events), "{}", request(), NOW);
    expect(first).toEqual({ applied: 2, ignored: 0, duplicates: 0 });
    expect(rpc).toHaveBeenCalledWith("record_notification_delivery", {
      p_channel: "email",
      p_provider_message_id: "m1",
      p_status: "delivered",
      p_detail: undefined,
    });
    expect([...rows.values()].map((r) => r.status)).toEqual(["processed", "processed"]);

    const again = await handleDeliveryWebhook(receiver(events), "{}", request(), NOW);
    expect(again).toEqual({ applied: 0, ignored: 0, duplicates: 2 });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("marks a report that changed nothing as ignored", async () => {
    rpc.mockResolvedValue(answer("unchanged"));
    const outcome = await handleDeliveryWebhook(
      receiver([delivered("e1", "m1")]),
      "{}",
      request(),
      NOW,
    );
    expect(outcome).toEqual({ applied: 0, ignored: 1, duplicates: 0 });
    expect(rows.get("resend:e1")?.status).toBe("ignored");
  });

  it("retries a recent report for a message not saved yet; ignores it later", async () => {
    rpc.mockResolvedValue(answer("not_found"));
    const recent = delivered("e1", "m1", minutesAgo(NOT_FOUND_RETRY_MINUTES - 1));
    await expect(
      handleDeliveryWebhook(receiver([recent]), "{}", request(), NOW),
    ).rejects.toBeInstanceOf(AppError);
    expect(rows.get("resend:e1")).toMatchObject({ status: "failed", attempts: 1 });

    // The provider sends it again, now with the message saved.
    rpc.mockResolvedValue(answer("delivered"));
    const retried = await handleDeliveryWebhook(receiver([recent]), "{}", request(), NOW);
    expect(retried.applied).toBe(1);
    expect(rows.get("resend:e1")).toMatchObject({ status: "processed", attempts: 2 });

    rpc.mockResolvedValue(answer("not_found"));
    const old = delivered("e2", "m-elsewhere", minutesAgo(NOT_FOUND_RETRY_MINUTES + 1));
    const outcome = await handleDeliveryWebhook(receiver([old]), "{}", request(), NOW);
    expect(outcome).toEqual({ applied: 0, ignored: 1, duplicates: 0 });
  });

  it("applies the rest of a batch when one report fails, then answers 500", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "boom" } })
      .mockResolvedValueOnce(answer("delivered"));
    await expect(
      handleDeliveryWebhook(
        receiver([delivered("e1", "m1"), delivered("e2", "m2")]),
        "{}",
        request(),
        NOW,
      ),
    ).rejects.toMatchObject({ code: "INTERNAL" });
    expect(rows.get("resend:e1")?.status).toBe("failed");
    expect(rows.get("resend:e2")?.status).toBe("processed");
  });

  it("drops reports older than the providers retry (a replay)", async () => {
    const old = delivered("e1", "m1", minutesAgo(MAX_REPORT_AGE_HOURS * 60 + 1));
    const outcome = await handleDeliveryWebhook(receiver([old]), "{}", request(), NOW);
    expect(outcome).toEqual({ applied: 0, ignored: 1, duplicates: 0 });
    expect(rows.size).toBe(0);
  });

  it("withdraws WhatsApp consent on a STOP", async () => {
    rpc.mockResolvedValue(answer(2));
    expect(await handleDeliveryWebhook(receiver([stop]), "{}", request(), NOW)).toEqual({
      applied: 1,
      ignored: 0,
      duplicates: 0,
    });
    expect(rpc).toHaveBeenCalledWith("record_whatsapp_opt_out", { p_phone: "+919876543210" });

    rows.clear();
    rpc.mockResolvedValue(answer(0));
    const nobody = await handleDeliveryWebhook(receiver([stop]), "{}", request(), NOW);
    expect(nobody.ignored).toBe(1);
  });
});
