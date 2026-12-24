import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  parseEvent,
  razorpayCollections,
  razorpayProvider,
  razorpayWebhooks,
  validSignature,
} from "./razorpay";
import { PaymentProviderError } from "./types";

const hmac = (message: string, secret: string) =>
  createHmac("sha256", secret).update(message).digest("hex");

const SUBSCRIPTION = {
  id: "sub_00000000000001",
  entity: "subscription",
  plan_id: "plan_00000000000001",
  status: "active",
  current_start: 1893456000, // 2030-01-01T00:00:00Z
  current_end: 1896134400, // 2030-02-01T00:00:00Z
  charge_at: 1896134400,
  short_url: "https://rzp.io/i/z3b1R61A9",
  paid_count: 1,
  total_count: 120,
  notes: { tenant_id: "t-1" },
};

const PAYMENT = {
  id: "pay_00000000000001",
  entity: "payment",
  amount: 117882,
  currency: "INR",
  status: "captured",
  method: "card",
  invoice_id: "inv_00000000000001",
  order_id: null,
  error_code: null,
  error_description: null,
  created_at: 1893456100,
};

const charged = JSON.stringify({
  entity: "event",
  account_id: "acc_00000000000001",
  event: "subscription.charged",
  contains: ["subscription", "payment"],
  payload: { subscription: { entity: SUBSCRIPTION }, payment: { entity: PAYMENT } },
  created_at: 1893456200,
});

describe("validSignature", () => {
  it("accepts the hex HMAC-SHA256 of the message, and nothing else", () => {
    const signature = hmac("body", "secret");
    expect(validSignature("body", signature, "secret")).toBe(true);
    expect(validSignature("body", signature.toUpperCase(), "secret")).toBe(true);
    expect(validSignature("body ", signature, "secret")).toBe(false);
    expect(validSignature("body", signature, "other")).toBe(false);
    expect(validSignature("body", signature.slice(1), "secret")).toBe(false);
    expect(validSignature("body", null, "secret")).toBe(false);
    expect(validSignature("body", "", "secret")).toBe(false);
  });
});

describe("razorpayWebhooks", () => {
  const webhooks = razorpayWebhooks("whsec");

  it("checks X-Razorpay-Signature against the raw body", () => {
    const signed = new Headers({ "x-razorpay-signature": hmac(charged, "whsec") });
    expect(webhooks.verify(charged, signed)).toBe(true);
    // Re-serialised JSON is a different body: the signature covers the exact bytes.
    expect(webhooks.verify(JSON.stringify(JSON.parse(charged), null, 1), signed)).toBe(false);
    expect(webhooks.verify(charged, new Headers())).toBe(false);
  });

  it("parses an event with its subscription and payment", () => {
    const event = webhooks.parse(charged, new Headers({ "x-razorpay-event-id": "evt_1" }));
    expect(event).toEqual({
      id: "evt_1",
      type: "subscription.charged",
      createdAt: new Date(1893456200 * 1000),
      subscription: {
        id: "sub_00000000000001",
        status: "active",
        planId: "plan_00000000000001",
        currentStart: new Date("2030-01-01T00:00:00Z"),
        currentEnd: new Date("2030-02-01T00:00:00Z"),
        chargeAt: new Date("2030-02-01T00:00:00Z"),
        shortUrl: "https://rzp.io/i/z3b1R61A9",
        paidCount: 1,
        totalCount: 120,
        notes: { tenant_id: "t-1" },
      },
      payment: {
        id: "pay_00000000000001",
        amountMinor: 117882,
        currency: "INR",
        status: "captured",
        method: "card",
        invoiceId: "inv_00000000000001",
        orderId: null,
        error: null,
        createdAt: new Date(1893456100 * 1000),
      },
      payload: JSON.parse(charged),
    });
  });
});

describe("parseEvent", () => {
  it("takes the id from a hash of the body when the header is missing", () => {
    const first = parseEvent(charged, new Headers());
    expect(first.id).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(parseEvent(charged, new Headers()).id).toBe(first.id);
  });

  it("reads a failed payment, empty notes and missing cycle dates", () => {
    const event = parseEvent(
      JSON.stringify({
        entity: "event",
        event: "subscription.pending",
        payload: {
          subscription: {
            entity: {
              ...SUBSCRIPTION,
              status: "pending",
              current_start: null,
              current_end: null,
              notes: [],
            },
          },
          payment: {
            entity: {
              ...PAYMENT,
              status: "failed",
              error_code: "BAD_REQUEST_ERROR",
              error_description: "Card declined",
            },
          },
        },
        created_at: 1893456200,
      }),
      new Headers({ "x-razorpay-event-id": "evt_2" }),
    );
    expect(event.subscription).toMatchObject({
      status: "pending",
      currentStart: null,
      currentEnd: null,
      notes: {},
    });
    expect(event.payment).toMatchObject({
      status: "failed",
      error: { code: "BAD_REQUEST_ERROR", description: "Card declined" },
    });
  });

  it("keeps events without a subscription or payment (refunds, other products)", () => {
    const event = parseEvent(
      JSON.stringify({ entity: "event", event: "refund.processed", payload: {}, created_at: 1 }),
      new Headers({ "x-razorpay-event-id": "evt_3" }),
    );
    expect(event).toMatchObject({ type: "refund.processed", subscription: null, payment: null });
  });

  it("refuses what isn't an event", () => {
    expect(() => parseEvent("not json", new Headers())).toThrow();
    expect(() => parseEvent("[]", new Headers())).toThrow(/not an object/);
    expect(() => parseEvent(JSON.stringify({ entity: "payment" }), new Headers())).toThrow(
      /without its type/,
    );
    expect(() =>
      parseEvent(JSON.stringify({ entity: "event", event: "x.y", payload: {} }), new Headers()),
    ).toThrow(/without created_at/);
  });
});

describe("razorpayProvider", () => {
  function setup(responses: { status?: number; body: unknown }[]) {
    const fetch = vi.fn(async () => {
      const next = responses.shift() ?? { body: {} };
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
    });
    const provider = razorpayProvider({
      keyId: "rzp_test_key",
      keySecret: "key-secret",
      baseUrl: "https://razorpay.test/v1",
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    const request = (i: number) => {
      const [url, init] = fetch.mock.calls[i] as unknown as [string, RequestInit];
      return {
        url,
        method: init.method,
        headers: new Headers(init.headers),
        body: init.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
      };
    };
    return { provider, request };
  }

  it("creates a plan charging the amount every cycle", async () => {
    const { provider, request } = setup([{ body: { id: "plan_1", entity: "plan" } }]);
    await expect(
      provider.createPlan({
        cycle: "monthly",
        amountMinor: 117882,
        currency: "INR",
        name: "₹1,178.82 a month",
        description: "Platform subscription",
        notes: { source: "makerzone" },
      }),
    ).resolves.toEqual({ id: "plan_1" });

    const sent = request(0);
    expect(sent).toMatchObject({ url: "https://razorpay.test/v1/plans", method: "POST" });
    expect(sent.headers.get("authorization")).toBe(
      `Basic ${Buffer.from("rzp_test_key:key-secret").toString("base64")}`,
    );
    expect(sent.headers.get("content-type")).toBe("application/json");
    expect(sent.body).toEqual({
      period: "monthly",
      interval: 1,
      item: {
        name: "₹1,178.82 a month",
        amount: 117882,
        currency: "INR",
        description: "Platform subscription",
      },
      notes: { source: "makerzone" },
    });
  });

  it("creates, fetches and cancels subscriptions", async () => {
    const { provider, request } = setup([
      { body: { ...SUBSCRIPTION, status: "created", paid_count: 0 } },
      { body: SUBSCRIPTION },
      { body: { ...SUBSCRIPTION, status: "cancelled" } },
    ]);

    const created = await provider.createSubscription({
      planId: "plan_00000000000001",
      totalCount: 120,
      startAt: new Date("2030-01-15T00:00:00Z"),
      notes: { tenant_id: "t-1" },
    });
    expect(created).toMatchObject({ id: "sub_00000000000001", status: "created", paidCount: 0 });
    expect(request(0).body).toEqual({
      plan_id: "plan_00000000000001",
      total_count: 120,
      customer_notify: false,
      start_at: 1894665600,
      notes: { tenant_id: "t-1" },
    });

    await expect(provider.fetchSubscription("sub_00000000000001")).resolves.toMatchObject({
      status: "active",
    });
    expect(request(1)).toMatchObject({
      url: "https://razorpay.test/v1/subscriptions/sub_00000000000001",
      method: "GET",
      body: undefined,
    });
    expect(request(1).headers.has("content-type")).toBe(false);

    await provider.cancelSubscription("sub_00000000000001", { atCycleEnd: true });
    expect(request(2)).toMatchObject({
      url: "https://razorpay.test/v1/subscriptions/sub_00000000000001/cancel",
      body: { cancel_at_cycle_end: true },
    });
  });

  it("refunds in full or in part", async () => {
    const refund = { id: "rfnd_1", payment_id: "pay_1", amount: 5000, status: "processed" };
    const { provider, request } = setup([{ body: refund }, { body: refund }]);
    await expect(provider.refund("pay_1")).resolves.toEqual({
      id: "rfnd_1",
      paymentId: "pay_1",
      amountMinor: 5000,
      status: "processed",
      notes: {},
    });
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/payments/pay_1/refund",
      body: {},
    });
    await provider.refund("pay_1", { amountMinor: 5000 });
    expect(request(1).body).toEqual({ amount: 5000 });
  });

  it("lists a payment's refunds, with their notes", async () => {
    const { provider, request } = setup([
      {
        body: {
          entity: "collection",
          count: 2,
          items: [
            { id: "rfnd_1", payment_id: "pay_1", amount: 5000, status: "processed", notes: [] },
            {
              id: "rfnd_2",
              payment_id: "pay_1",
              amount: 2500,
              status: "pending",
              notes: { refund_id: "r-1" },
            },
          ],
        },
      },
      { body: { entity: "collection", count: 0, items: [] } },
    ]);
    await expect(provider.listRefunds("pay_1")).resolves.toEqual([
      { id: "rfnd_1", paymentId: "pay_1", amountMinor: 5000, status: "processed", notes: {} },
      {
        id: "rfnd_2",
        paymentId: "pay_1",
        amountMinor: 2500,
        status: "pending",
        notes: { refund_id: "r-1" },
      },
    ]);
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/payments/pay_1/refunds",
      method: "GET",
    });
    await expect(provider.listRefunds("pay_2")).resolves.toEqual([]);
  });

  it("lists a subscription's paid charges, oldest first, page by page", async () => {
    const invoice = (n: number, status = "paid") => ({
      id: `inv_${n}`,
      entity: "invoice",
      subscription_id: "sub_1",
      payment_id: status === "paid" ? `pay_${n}` : null,
      status,
      billing_start: 1_800_000_000 + n * 2_592_000,
      billing_end: 1_800_000_000 + (n + 1) * 2_592_000,
      paid_at: status === "paid" ? 1_800_000_000 + n * 2_592_000 + 60 : null,
    });
    // A full first page (newest first) means there may be another.
    const firstPage = Array.from({ length: 100 }, (_, i) => invoice(101 - i));
    const { provider, request } = setup([
      { body: { entity: "collection", count: 100, items: firstPage } },
      { body: { entity: "collection", count: 2, items: [invoice(1), invoice(0, "issued")] } },
    ]);

    const charges = await provider.listCharges("sub_1");
    expect(charges).toHaveLength(101);
    expect(charges[0]).toEqual({
      invoiceId: "inv_1",
      paymentId: "pay_1",
      periodStart: new Date((1_800_000_000 + 2_592_000) * 1000),
      periodEnd: new Date((1_800_000_000 + 2 * 2_592_000) * 1000),
      paidAt: new Date((1_800_000_000 + 2_592_000 + 60) * 1000),
    });
    expect(charges.at(-1)?.paymentId).toBe("pay_101");
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/invoices?subscription_id=sub_1&count=100&skip=0",
      method: "GET",
    });
    expect(request(1).url).toBe(
      "https://razorpay.test/v1/invoices?subscription_id=sub_1&count=100&skip=100",
    );
  });

  it("fetches a payment", async () => {
    const { provider, request } = setup([
      {
        body: {
          id: "pay_1",
          entity: "payment",
          amount: 141364,
          currency: "INR",
          status: "captured",
          method: "upi",
          invoice_id: "inv_1",
          created_at: 1_800_000_060,
        },
      },
    ]);
    await expect(provider.fetchPayment("pay_1")).resolves.toMatchObject({
      id: "pay_1",
      amountMinor: 141364,
      status: "captured",
      method: "upi",
      invoiceId: "inv_1",
      createdAt: new Date(1_800_000_060_000),
    });
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/payments/pay_1",
      method: "GET",
    });
  });

  it("throws Razorpay's own error", async () => {
    const { provider } = setup([
      {
        status: 400,
        body: {
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "The amount must be atleast INR 1.00",
            field: "amount",
          },
        },
      },
    ]);
    const failure = provider.createPlan({
      cycle: "monthly",
      amountMinor: 50,
      currency: "INR",
      name: "x",
    });
    await expect(failure).rejects.toBeInstanceOf(PaymentProviderError);
    await expect(failure).rejects.toMatchObject({
      provider: "razorpay",
      status: 400,
      code: "BAD_REQUEST_ERROR",
      field: "amount",
      message: "The amount must be atleast INR 1.00",
    });
  });

  it("says when Razorpay can't be reached", async () => {
    const provider = razorpayProvider({
      keyId: "rzp_test_key",
      keySecret: "key-secret",
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof globalThis.fetch,
    });
    await expect(provider.fetchSubscription("sub_1")).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });
  });

  it("checks the checkout's signature with the key secret and our subscription id", () => {
    const { provider } = setup([]);
    const signature = hmac("pay_1|sub_1", "key-secret");
    expect(
      provider.verifyCheckout({ subscriptionId: "sub_1", paymentId: "pay_1", signature }),
    ).toBe(true);
    expect(
      provider.verifyCheckout({ subscriptionId: "sub_2", paymentId: "pay_1", signature }),
    ).toBe(false);
    expect(provider.publicKey).toBe("rzp_test_key");
  });
});

describe("razorpayCollections (a business's own account, Task 10.6)", () => {
  function setup(responses: { status?: number; body: unknown }[]) {
    const fetch = vi.fn(async () => {
      const next = responses.shift() ?? { body: {} };
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
    });
    const account = razorpayCollections({
      keyId: "rzp_live_business1",
      keySecret: "business-secret",
      baseUrl: "https://razorpay.test/v1",
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    const request = (i: number) => {
      const [url, init] = fetch.mock.calls[i] as unknown as [string, RequestInit];
      return {
        url,
        method: init.method,
        headers: new Headers(init.headers),
        body: init.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
      };
    };
    return { account, request, fetch };
  }

  it("checks the keys: true when Razorpay answers, false when it refuses them", async () => {
    const { account, request } = setup([
      { body: { entity: "collection", count: 0, items: [] } },
      {
        status: 401,
        body: { error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } },
      },
    ]);
    await expect(account.verifyKeys()).resolves.toBe(true);
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/orders?count=1",
      method: "GET",
    });
    expect(request(0).headers.get("authorization")).toBe(
      `Basic ${Buffer.from("rzp_live_business1:business-secret").toString("base64")}`,
    );
    await expect(account.verifyKeys()).resolves.toBe(false);
    expect(account.publicKey).toBe("rzp_live_business1");
  });

  it("throws when Razorpay fails otherwise while checking the keys", async () => {
    const { account } = setup([{ status: 500, body: { error: { description: "down" } } }]);
    await expect(account.verifyKeys()).rejects.toMatchObject({ status: 500 });
  });

  it("creates an order for the deposit", async () => {
    const { account, request } = setup([
      {
        body: { id: "order_1", entity: "order", amount: 20000, currency: "INR", status: "created" },
      },
    ]);
    await expect(
      account.createOrder({
        amountMinor: 20000,
        currency: "INR",
        receipt: "dep-1",
        notes: { deposit_id: "dep-1" },
      }),
    ).resolves.toEqual({ id: "order_1", amountMinor: 20000, currency: "INR", status: "created" });
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/orders",
      method: "POST",
      body: { amount: 20000, currency: "INR", receipt: "dep-1", notes: { deposit_id: "dep-1" } },
    });
  });

  it("lists an order's payments, captures and refunds", async () => {
    const { account, request } = setup([
      { body: { items: [{ ...PAYMENT, order_id: "order_1", status: "authorized" }] } },
      { body: { ...PAYMENT, order_id: "order_1", status: "captured" } },
      {
        body: {
          id: "rfnd_1",
          payment_id: PAYMENT.id,
          amount: 117882,
          status: "pending",
          notes: {},
        },
      },
      { body: { items: [] } },
    ]);
    const [payment] = await account.listOrderPayments("order_1");
    expect(payment).toMatchObject({ id: PAYMENT.id, status: "authorized", orderId: "order_1" });
    expect(request(0)).toMatchObject({
      url: "https://razorpay.test/v1/orders/order_1/payments",
      method: "GET",
    });

    await expect(account.capturePayment(PAYMENT.id, 117882, "INR")).resolves.toMatchObject({
      status: "captured",
    });
    expect(request(1)).toMatchObject({
      url: `https://razorpay.test/v1/payments/${PAYMENT.id}/capture`,
      method: "POST",
      body: { amount: 117882, currency: "INR" },
    });

    await expect(
      account.refund(PAYMENT.id, { notes: { deposit_id: "dep-1", reason: "late" } }),
    ).resolves.toMatchObject({ id: "rfnd_1", paymentId: PAYMENT.id });
    // In full: no amount.
    expect(request(2)).toMatchObject({
      url: `https://razorpay.test/v1/payments/${PAYMENT.id}/refund`,
      method: "POST",
      body: { notes: { deposit_id: "dep-1", reason: "late" } },
    });

    await expect(account.listRefunds(PAYMENT.id)).resolves.toEqual([]);
    expect(request(3).url).toBe(`https://razorpay.test/v1/payments/${PAYMENT.id}/refunds`);
  });
});
