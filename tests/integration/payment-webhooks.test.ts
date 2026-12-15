/**
 * Task 9.1: payment webhooks and the provider's plans against the real
 * database (webhook_events, provider_plan / save_provider_plan). Razorpay
 * itself is not called: the webhooks are signed here with a test secret, and
 * the provider that makes plans is a stand-in.
 */
import { createHmac, randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { ensureProviderPlan, handleWebhook } from "@/modules/subscriptions/server";
import type { PaymentProvider } from "@/services/payments";
import { razorpayWebhooks } from "@/services/payments/razorpay";

import { INTEGRATION, adminClient } from "./support";

const SECRET = "integration-webhook-secret";
const receiver = razorpayWebhooks(SECRET);

function delivery(eventId: string, type = "subscription.charged") {
  const body = JSON.stringify({
    entity: "event",
    account_id: "acc_test",
    event: type,
    contains: [],
    payload: {},
    created_at: Math.floor(Date.now() / 1000),
  });
  const headers = new Headers({
    "x-razorpay-signature": createHmac("sha256", SECRET).update(body).digest("hex"),
    "x-razorpay-event-id": eventId,
  });
  return [body, headers] as const;
}

async function stored(eventId: string) {
  const { data, error } = await adminClient()
    .from("webhook_events")
    .select("event_type, status, attempts, last_error")
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

describe.skipIf(!INTEGRATION)("payment webhooks", () => {
  it("stores a signed event once and handles it once", async () => {
    const id = `evt_${randomUUID()}`;
    const handler = vi.fn(async () => {});
    const handlers = { "subscription.charged": handler };

    await expect(handleWebhook(receiver, ...delivery(id), handlers)).resolves.toMatchObject({
      status: "processed",
      duplicate: false,
    });
    await expect(handleWebhook(receiver, ...delivery(id), handlers)).resolves.toMatchObject({
      duplicate: true,
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await stored(id)).toEqual({
      event_type: "subscription.charged",
      status: "processed",
      attempts: 1,
      last_error: null,
    });
  });

  it("keeps a failed event for the provider's retry", async () => {
    const id = `evt_${randomUUID()}`;
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error("not yet"))
      .mockResolvedValue(undefined);
    const handlers = { "subscription.charged": handler };

    await expect(handleWebhook(receiver, ...delivery(id), handlers)).rejects.toMatchObject({
      code: "INTERNAL",
    });
    expect(await stored(id)).toMatchObject({
      status: "failed",
      attempts: 1,
      last_error: "not yet",
    });

    await handleWebhook(receiver, ...delivery(id), handlers);
    expect(await stored(id)).toMatchObject({ status: "processed", attempts: 2, last_error: null });
  });

  it("marks events nobody handles as ignored, and stores nothing unsigned", async () => {
    const id = `evt_${randomUUID()}`;
    await handleWebhook(receiver, ...delivery(id, "payment.captured"), {});
    expect(await stored(id)).toMatchObject({ status: "ignored" });

    const [body] = delivery(`evt_${randomUUID()}`);
    const forged = new Headers({
      "x-razorpay-signature": "0".repeat(64),
      "x-razorpay-event-id": "x",
    });
    await expect(handleWebhook(receiver, body, forged, {})).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(await stored("x")).toBeNull();
  });
});

describe.skipIf(!INTEGRATION)("the provider's plans", () => {
  it("makes one plan per charge and reuses it", async () => {
    // A charge no other run has used.
    const amountMinor = 100_000 + Math.floor(Math.random() * 1_000_000);
    let made = 0;
    const provider = {
      name: "razorpay",
      createPlan: vi.fn(async () => ({ id: `plan_${randomUUID()}_${++made}` })),
    } as unknown as PaymentProvider;
    const charge = { cycle: "monthly", amountMinor, currency: "INR" } as const;

    const first = await ensureProviderPlan(provider, charge);
    await expect(ensureProviderPlan(provider, charge)).resolves.toBe(first);
    expect(provider.createPlan).toHaveBeenCalledTimes(1);

    const yearly = await ensureProviderPlan(provider, { ...charge, cycle: "yearly" });
    expect(yearly).not.toBe(first);
  });
});
