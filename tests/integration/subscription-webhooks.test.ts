/**
 * Task 9.10: Razorpay's webhooks end to end (§30 "Payment webhooks"): each
 * event signed as Razorpay signs it, posted to POST /api/webhooks/razorpay,
 * handled by the real handlers against the real database. Nothing calls
 * Razorpay: the provider the checkout and the reconciliation talk to is a
 * stand-in.
 *
 * One business, Noor's, checks out Growth monthly and then lives through:
 *   signatures      unsigned, tampered, wrong secret, too old → refused, nothing stored
 *   duplicates      the same event again, the same payment under a new event id
 *   out of order    a later renewal before an earlier one; failures older than a payment
 *   reconciliation  a renewal whose webhook never came, then the late webhook
 *
 * Times are minutes before the test started, so each event is recent (the
 * route refuses events older than 72 hours) and in a known order. Periods are
 * 30 days, the first starting 50 minutes before the test.
 */
import { createHmac, randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as razorpayWebhook } from "@/app/api/webhooks/razorpay/route";
import { reconcileSubscriptions, startCheckout } from "@/modules/subscriptions/server";
import type {
  PaymentProvider,
  ProviderCharge,
  ProviderPayment,
  ProviderSubscription,
} from "@/services/payments";

import { INTEGRATION, adminClient, call, createUser, slug, userClient } from "./support";

// Read when the route's modules load, so set before the imports above run.
const { SECRET } = vi.hoisted(() => {
  const SECRET = "integration-webhook-secret-9-10";
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", SECRET);
  return { SECRET };
});

const razorpayId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`;
const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

const started = new Date(Math.floor(Date.now() / 1000) * 1000);
const minutesAgo = (minutes: number) => new Date(started.getTime() - minutes * 60_000);
const DAY = 86_400_000;
const firstStart = minutesAgo(50);
/** The k-th 30-day period (0: the first, paid at checkout). */
const period = (k: number) => ({
  start: new Date(firstStart.getTime() + k * 30 * DAY),
  end: new Date(firstStart.getTime() + (k + 1) * 30 * DAY),
});

// ── What Razorpay sends ────────────────────────────────────────────────────
type Body = Record<string, unknown>;

function event(type: string, at: Date, payload: Body): Body {
  return {
    entity: "event",
    account_id: "acc_test",
    event: type,
    contains: Object.keys(payload),
    payload,
    created_at: seconds(at),
  };
}

function subscriptionEntity(id: string, k: number, paidCount: number, status = "active") {
  const { start, end } = period(k);
  return {
    entity: {
      id,
      entity: "subscription",
      plan_id: "plan_test",
      status,
      current_start: seconds(start),
      current_end: seconds(end),
      charge_at: seconds(end),
      paid_count: paidCount,
      total_count: 120,
      notes: [],
    },
  };
}

function paymentEntity(id: string, amountMinor: number, at: Date) {
  return {
    entity: {
      id,
      entity: "payment",
      amount: amountMinor,
      currency: "INR",
      status: "captured",
      method: "upi",
      invoice_id: `inv_${id}`,
      created_at: seconds(at),
    },
  };
}

/** Posts a body to the webhook route, signed with the webhook secret unless told otherwise. */
async function deliver(
  body: Body,
  options: { eventId?: string; secret?: string; signedBody?: Body; signature?: string } = {},
) {
  const signature =
    options.signature ??
    createHmac("sha256", options.secret ?? SECRET)
      .update(JSON.stringify(options.signedBody ?? body))
      .digest("hex");
  // call() sends JSON.stringify(body): the very text signed above.
  return call(razorpayWebhook, "/api/webhooks/razorpay", {
    method: "POST",
    body,
    headers: {
      "x-razorpay-signature": signature,
      "x-razorpay-event-id": options.eventId ?? razorpayId("evt"),
    },
  });
}

// ── The stand-in provider ──────────────────────────────────────────────────
/** What the stand-in says about Noor's subscription when the reconciliation asks. */
const atProvider: {
  subscription?: ProviderSubscription;
  charges: ProviderCharge[];
  payments: Map<string, ProviderPayment>;
} = { charges: [], payments: new Map() };

const notExpected = (name: string) =>
  vi.fn(async () => {
    throw new Error(`${name} was not expected`);
  });

const provider = {
  name: "razorpay",
  publicKey: "rzp_test_integration",
  createPlan: vi.fn(async () => ({ id: razorpayId("plan") })),
  createSubscription: vi.fn(async () => ({ id: razorpayId("sub") })),
  cancelSubscription: vi.fn(async () => ({})),
  verifyCheckout: vi.fn(() => true),
  // Other tests' subscriptions may be due a check too: for them, nothing new.
  fetchSubscription: vi.fn(async (id: string) =>
    id === atProvider.subscription?.id
      ? atProvider.subscription
      : {
          id,
          status: "active",
          planId: "plan_other",
          currentStart: null,
          currentEnd: null,
          chargeAt: null,
          shortUrl: null,
          paidCount: 0,
          totalCount: null,
          notes: {},
        },
  ),
  listCharges: vi.fn(async (id: string) =>
    id === atProvider.subscription?.id ? atProvider.charges : [],
  ),
  fetchPayment: vi.fn(async (id: string) => {
    const payment = atProvider.payments.get(id);
    if (!payment) throw new Error(`no payment ${id}`);
    return payment;
  }),
  refund: notExpected("refund"),
  listRefunds: notExpected("listRefunds"),
} as unknown as PaymentProvider;

describe.skipIf(!INTEGRATION)("Razorpay webhooks end to end", () => {
  let tenantId: string;
  let sub: string;
  let amountMinor: number;
  const paymentIds = Array.from({ length: 5 }, () => razorpayId("pay"));

  /** subscription.charged for payment k (0: the checkout's), paying for period `k`. */
  const charged = (k: number, at: Date) =>
    event("subscription.charged", at, {
      subscription: subscriptionEntity(sub, k, k + 1),
      payment: paymentEntity(paymentIds[k], amountMinor, at),
    });
  const lifecycle = (type: string, k: number, at: Date) =>
    event(type, at, { subscription: subscriptionEntity(sub, k, k + 1, type.split(".")[1]) });

  /** Noor's live subscription and the payments recorded, oldest first. */
  async function state() {
    const admin = adminClient();
    const subscription = await admin
      .from("subscriptions")
      .select("status, current_period_end, provider_subscription_id")
      .eq("tenant_id", tenantId)
      .not("status", "in", "(expired,closed)")
      .single();
    if (subscription.error) throw subscription.error;
    const payments = await admin
      .from("subscription_payments")
      .select("provider_payment_id")
      .eq("tenant_id", tenantId)
      .order("paid_at");
    if (payments.error) throw payments.error;
    return {
      status: subscription.data.status,
      periodEnd: new Date(subscription.data.current_period_end).getTime(),
      providerSubscriptionId: subscription.data.provider_subscription_id,
      payments: payments.data.map((p) => p.provider_payment_id),
    };
  }

  async function stored(eventId: string) {
    const { data, error } = await adminClient()
      .from("webhook_events")
      .select("status, attempts")
      .eq("provider", "razorpay")
      .eq("event_id", eventId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  beforeAll(async () => {
    const noor = await createUser("noor");
    const client = userClient(noor.token);
    const created = await client.rpc("provision_tenant", {
      p_slug: slug("noor"),
      p_legal_name: "Noor Studio",
      p_display_name: "Noor Studio",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    tenantId = created.data;

    const checkout = await startCheckout(
      client,
      { tenantId, name: "Noor Studio", email: noor.email },
      { planKey: "growth", billingCycle: "monthly" },
      provider,
    );
    sub = checkout.subscriptionId;
    amountMinor = Math.round(checkout.total * 100);
  });

  it("refuses what Razorpay didn't sign, and events too old to be its retry", async () => {
    const body = charged(0, minutesAgo(45));
    const refused = [
      ["unsigned", { signature: "" }],
      ["forged", { signature: "0".repeat(64) }],
      ["wrong secret", { secret: "someone-else's-secret" }],
      ["tampered", { signedBody: { ...body, account_id: "acc_other" } }],
    ] as const;
    for (const [, options] of refused) {
      const eventId = razorpayId("evt");
      const res = await deliver(body, { ...options, eventId });
      expect(res.status).toBe(401);
      expect(await stored(eventId)).toBeNull();
    }

    // Signed, but from before Razorpay's 24 hours of retries (and our 72): a replay.
    const oldId = razorpayId("evt");
    const old = await deliver(charged(0, new Date(started.getTime() - 73 * 3_600_000)), {
      eventId: oldId,
    });
    expect(old.status).toBe(422);
    expect(await stored(oldId)).toBeNull();

    expect(await state()).toMatchObject({ status: "trialing", payments: [] });
  });

  it("puts the business on its plan with the first charge, once however often it comes", async () => {
    const first = charged(0, minutesAgo(45));
    const eventId = razorpayId("evt");
    const res = await deliver(first, { eventId });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ received: true, duplicate: false });
    expect(await stored(eventId)).toEqual({ status: "processed", attempts: 1 });
    expect(await state()).toEqual({
      status: "active",
      periodEnd: period(0).end.getTime(),
      providerSubscriptionId: sub,
      payments: [paymentIds[0]],
    });

    // The same delivery again (Razorpay didn't get our answer): acknowledged, nothing done.
    const again = await deliver(first, { eventId });
    expect(again.json).toEqual({ received: true, duplicate: true });
    expect(await stored(eventId)).toEqual({ status: "processed", attempts: 1 });

    // The same payment under another event id: handled, still one payment.
    const resent = await deliver(first);
    expect(resent.json).toEqual({ received: true, duplicate: false });
    expect((await state()).payments).toEqual([paymentIds[0]]);
  });

  it("keeps the latest period when renewals arrive out of order, recording each once", async () => {
    // The third period's charge first, then the second's, twice at the same moment
    // under different event ids (two deliveries racing): one payment.
    expect((await deliver(charged(2, minutesAgo(30)))).status).toBe(200);
    expect((await state()).periodEnd).toBe(period(2).end.getTime());
    const racing = await Promise.all([
      deliver(charged(1, minutesAgo(40))),
      deliver(charged(1, minutesAgo(40))),
    ]);
    expect(racing.map((res) => res.status)).toEqual([200, 200]);

    const after = await state();
    expect(after.periodEnd).toBe(period(2).end.getTime());
    expect(after.payments).toEqual([paymentIds[0], paymentIds[1], paymentIds[2]]);
  });

  it("ignores failures older than the last payment, and acts on newer ones", async () => {
    // A failed charge from before the payment 30 minutes ago, delivered late.
    const stale = razorpayId("evt");
    expect(
      (await deliver(lifecycle("subscription.pending", 2, minutesAgo(35)), { eventId: stale }))
        .status,
    ).toBe(200);
    expect(await stored(stale)).toMatchObject({ status: "ignored" });
    expect((await state()).status).toBe("active");

    // A renewal that failed after it: past due.
    const failed = razorpayId("evt");
    await deliver(lifecycle("subscription.pending", 2, minutesAgo(20)), { eventId: failed });
    expect(await stored(failed)).toMatchObject({ status: "processed" });
    expect((await state()).status).toBe("past_due");

    // Razorpay's retry pays it: active again, for the next period.
    await deliver(charged(3, minutesAgo(10)));
    expect(await state()).toMatchObject({ status: "active", periodEnd: period(3).end.getTime() });

    // "Retries used up", sent before that payment and delivered after it: changes nothing.
    const halted = razorpayId("evt");
    await deliver(lifecycle("subscription.halted", 2, minutesAgo(15)), { eventId: halted });
    expect(await stored(halted)).toMatchObject({ status: "ignored" });
    expect((await state()).status).toBe("active");
  });

  it("records a renewal whose webhook never came, and the late webhook changes nothing", async () => {
    const before = await state();
    expect(before.payments).toHaveLength(4);

    // Razorpay charged the fifth period; the webhook didn't arrive.
    const paidAt = minutesAgo(5);
    atProvider.subscription = {
      id: sub,
      status: "active",
      planId: "plan_test",
      currentStart: period(4).start,
      currentEnd: period(4).end,
      chargeAt: period(4).end,
      shortUrl: null,
      paidCount: 5,
      totalCount: 120,
      notes: {},
    };
    atProvider.charges = paymentIds.map((paymentId, k) => ({
      invoiceId: `inv_${paymentId}`,
      paymentId,
      periodStart: period(k).start,
      periodEnd: period(k).end,
      paidAt: k === 4 ? paidAt : minutesAgo(45 - k * 10),
    }));
    atProvider.payments.set(paymentIds[4], {
      id: paymentIds[4],
      amountMinor,
      currency: "INR",
      status: "captured",
      method: "upi",
      invoiceId: `inv_${paymentIds[4]}`,
      orderId: null,
      error: null,
      createdAt: paidAt,
    });

    const run = await reconcileSubscriptions(provider, 100);
    expect(run.payments).toBe(1);
    // Only the payment it didn't have was asked about.
    expect(provider.fetchPayment).toHaveBeenCalledTimes(1);
    const reconciled = await state();
    expect(reconciled).toMatchObject({ status: "active", periodEnd: period(4).end.getTime() });
    expect(reconciled.payments).toEqual([...before.payments, paymentIds[4]]);

    // The webhook turns up after all: acknowledged, recorded once.
    const late = await deliver(charged(4, paidAt));
    expect(late.status).toBe(200);
    expect(await state()).toEqual(reconciled);
  });
});
