/**
 * Task 9.2: subscribing online against the real database. Ira's business is
 * on its Starter trial; she checks out Growth monthly, Razorpay (a stand-in
 * here) charges it and sends subscription.charged, signed with a test secret,
 * and the business is on Growth. Nothing calls Razorpay.
 */
import { createHmac, randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  getCheckoutQuote,
  handleWebhook,
  startCheckout,
  verifyCheckoutPayment,
} from "@/modules/subscriptions/server";
import type { PaymentProvider } from "@/services/payments";
import { razorpayWebhooks } from "@/services/payments/razorpay";

import { INTEGRATION, adminClient, createUser, slug, userClient, type TestUser } from "./support";

const SECRET = "integration-webhook-secret";
const receiver = razorpayWebhooks(SECRET);
const razorpayId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`;

const provider = {
  name: "razorpay",
  publicKey: "rzp_test_integration",
  createPlan: vi.fn(async () => ({ id: razorpayId("plan") })),
  createSubscription: vi.fn(async () => ({ id: razorpayId("sub") })),
  cancelSubscription: vi.fn(async () => ({})),
  verifyCheckout: vi.fn(() => true),
} as unknown as PaymentProvider;

/** subscription.charged, as Razorpay signs and sends it. */
function charged(subscriptionId: string, paymentId: string, amountMinor: number) {
  const now = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    entity: "event",
    account_id: "acc_test",
    event: "subscription.charged",
    contains: ["subscription", "payment"],
    payload: {
      subscription: {
        entity: {
          id: subscriptionId,
          entity: "subscription",
          plan_id: "plan_x",
          status: "active",
          current_start: now,
          current_end: now + 30 * 86_400,
          charge_at: now + 30 * 86_400,
          paid_count: 1,
          total_count: 120,
          notes: [],
        },
      },
      payment: {
        entity: {
          id: paymentId,
          entity: "payment",
          amount: amountMinor,
          currency: "INR",
          status: "captured",
          method: "upi",
          invoice_id: razorpayId("inv"),
          created_at: now,
        },
      },
    },
    created_at: now,
  });
  const headers = new Headers({
    "x-razorpay-signature": createHmac("sha256", SECRET).update(body).digest("hex"),
    "x-razorpay-event-id": razorpayId("evt"),
  });
  return [body, headers] as const;
}

describe.skipIf(!INTEGRATION)("subscribing online", () => {
  let ira: TestUser;
  let tenantId: string;

  beforeAll(async () => {
    ira = await createUser("ira");
    const created = await userClient(ira.token).rpc("provision_tenant", {
      p_slug: slug("ira"),
      p_legal_name: "Ira Studio",
      p_display_name: "Ira Studio",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    tenantId = created.data;
  });

  it("checks out, is charged, and is on the plan", async () => {
    const client = userClient(ira.token);
    const quote = await getCheckoutQuote(client, tenantId, "growth", "monthly");
    expect(quote).toMatchObject({ planKey: "growth", taxRate: 18 });
    expect(quote.total).toBeCloseTo(quote.subtotal * 1.18, 2);

    const business = { tenantId, name: "Ira Studio", email: ira.email };
    const input = { planKey: "growth", billingCycle: "monthly" } as const;
    const checkout = await startCheckout(client, business, input, provider);
    expect(checkout).toMatchObject({ keyId: "rzp_test_integration", total: quote.total });
    await expect(startCheckout(client, business, input, provider)).resolves.toMatchObject({
      changeId: checkout.changeId,
      subscriptionId: checkout.subscriptionId,
    });
    expect(provider.createSubscription).toHaveBeenCalledTimes(1);

    const paymentId = razorpayId("pay");
    const amountMinor = Math.round(checkout.total * 100);
    await expect(
      handleWebhook(receiver, ...charged(checkout.subscriptionId, paymentId, amountMinor)),
    ).resolves.toMatchObject({ status: "processed" });

    const admin = adminClient();
    const subscription = await admin
      .from("subscriptions")
      .select("id, status, billing_cycle, provider, provider_subscription_id")
      .eq("tenant_id", tenantId)
      .eq("status", "active")
      .single();
    if (subscription.error) throw subscription.error;
    expect(subscription.data).toMatchObject({
      billing_cycle: "monthly",
      provider: "razorpay",
      provider_subscription_id: checkout.subscriptionId,
    });
    const plan = await admin
      .from("subscription_items")
      .select("ref_key")
      .eq("subscription_id", subscription.data.id)
      .eq("item_type", "plan")
      .single();
    expect(plan.data).toEqual({ ref_key: "growth" });

    // The owner sees the payment, and the page learns it went through.
    const payments = await client
      .from("subscription_payments")
      .select("provider_payment_id, amount");
    expect(payments.data).toEqual([{ provider_payment_id: paymentId, amount: checkout.total }]);
    await expect(
      verifyCheckoutPayment(
        client,
        tenantId,
        { subscriptionId: checkout.subscriptionId, paymentId, signature: "0".repeat(64) },
        provider,
      ),
    ).resolves.toEqual({ status: "paid" });

    // Razorpay sends it again under another event id: recorded once.
    await handleWebhook(receiver, ...charged(checkout.subscriptionId, paymentId, amountMinor));
    const again = await client.from("subscription_payments").select("id");
    expect(again.data).toHaveLength(1);

    // On this plan now: nothing to buy. A higher plan is an upgrade (Task 9.4).
    await expect(startCheckout(client, business, input, provider)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(
      startCheckout(client, business, { ...input, planKey: "professional" }, provider),
    ).resolves.toMatchObject({ kind: "upgrade", startsAt: null });
  });

  it("ignores a charge for a subscription made elsewhere", async () => {
    await expect(
      handleWebhook(receiver, ...charged(razorpayId("sub"), razorpayId("pay"), 10_000)),
    ).resolves.toMatchObject({ status: "ignored" });
  });
});
