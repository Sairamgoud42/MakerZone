import { beforeEach, describe, expect, it, vi } from "vitest";

const adminRpc = vi.hoisted(() => vi.fn());
const ensureProviderPlan = vi.hoisted(() => vi.fn());
const confirmScheduledChange = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: adminRpc }) }));
vi.mock("./provider-plans", () => ({ ensureProviderPlan }));
vi.mock("./plan-changes", () => ({ confirmScheduledChange }));

import type { PaymentProvider } from "@/services/payments";

import { getCheckoutQuote, startCheckout, verifyCheckoutPayment } from "./checkout";

const createSubscription = vi.fn<PaymentProvider["createSubscription"]>();
const cancelSubscription = vi.fn<PaymentProvider["cancelSubscription"]>();
const verifyCheckout = vi.fn<PaymentProvider["verifyCheckout"]>();
const provider = {
  name: "razorpay",
  publicKey: "rzp_test_abc",
  createSubscription,
  cancelSubscription,
  verifyCheckout,
} as unknown as PaymentProvider;

const QUOTE = {
  plan_key: "growth",
  plan_name: "Growth",
  billing_cycle: "monthly",
  currency: "INR",
  lines: [
    { type: "plan", key: "growth", name: "Growth", amount: 999 },
    { type: "module", key: "inventory", name: "Inventory", amount: 199 },
  ],
  subtotal: 1198,
  tax_rate: 18,
  tax_amount: 215.64,
  total: 1413.64,
  starts_at: null,
  credit_estimate: 0,
};
const quoted = (overrides: Record<string, unknown> = {}) => ({
  ...QUOTE,
  kind: "subscribe",
  over_limits: [],
  ...overrides,
});
const started = (overrides: Record<string, unknown> = {}) => ({
  ...QUOTE,
  kind: "subscribe",
  change_id: "chg-1",
  reused: false,
  provider_subscription_id: null,
  abandoned_provider_subscription_ids: [],
  ...overrides,
});

/** The caller's client: rpc, and subscription_changes looked up by provider subscription. */
function userClient(rpcResult: unknown, change: { status: string; kind?: string } | null = null) {
  const rpc = vi.fn(async () => rpcResult);
  const filters: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    maybeSingle: async () => ({ data: change, error: null }),
  };
  const client = { rpc, from: vi.fn(() => query) };
  return { client: client as never, rpc, filters };
}

const BUSINESS = { tenantId: "t-1", name: "Glow Salon", email: "owner@example.com" };
const INPUT = { planKey: "growth", billingCycle: "monthly" } as const;

beforeEach(() => {
  adminRpc.mockReset().mockResolvedValue({ data: null, error: null });
  ensureProviderPlan.mockReset().mockResolvedValue("plan_X");
  createSubscription.mockReset();
  cancelSubscription.mockReset().mockResolvedValue({} as never);
  verifyCheckout.mockReset();
  confirmScheduledChange.mockReset().mockResolvedValue({ status: "confirmed" });
});

describe("getCheckoutQuote", () => {
  it("asks the database for the price", async () => {
    const { client, rpc } = userClient({ data: quoted(), error: null });
    await expect(getCheckoutQuote(client, "t-1", "growth", "monthly")).resolves.toEqual({
      planKey: "growth",
      planName: "Growth",
      billingCycle: "monthly",
      currency: "INR",
      lines: QUOTE.lines,
      subtotal: 1198,
      taxRate: 18,
      taxAmount: 215.64,
      total: 1413.64,
      kind: "subscribe",
      startsAt: null,
      creditEstimate: 0,
      overLimits: [],
    });
    expect(rpc).toHaveBeenCalledWith("subscription_quote", {
      p_tenant_id: "t-1",
      p_plan_key: "growth",
      p_billing_cycle: "monthly",
    });
  });

  it("says how the change would happen, and what stands in its way", async () => {
    const { client } = userClient({
      data: quoted({
        kind: "upgrade",
        credit_estimate: "312.50",
        over_limits: [{ metric: "staff", name: "Staff", used: 7, limit: 5 }],
      }),
      error: null,
    });
    await expect(getCheckoutQuote(client, "t-1", "growth", "monthly")).resolves.toMatchObject({
      kind: "upgrade",
      startsAt: null,
      creditEstimate: 312.5,
      overLimits: [{ metric: "staff", name: "Staff", used: 7, limit: 5 }],
    });
  });

  it("says when the plan is the one the business already has", async () => {
    const { client } = userClient({ data: quoted({ kind: "current" }), error: null });
    await expect(getCheckoutQuote(client, "t-1", "growth", "monthly")).resolves.toMatchObject({
      kind: "current",
    });
  });

  it("says why a plan can't be bought", async () => {
    const { client } = userClient({
      data: null,
      error: { code: "P0002", message: "that plan can't be bought online" },
    });
    await expect(getCheckoutQuote(client, "t-1", "enterprise", "monthly")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "That plan can't be bought online.",
    });
  });
});

describe("startCheckout", () => {
  it("is off without a payment provider, and starts nothing", async () => {
    const { client, rpc } = userClient({ data: started(), error: null });
    await expect(startCheckout(client, BUSINESS, INPUT, null)).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("makes a Razorpay subscription for the charge the database priced", async () => {
    const { client, rpc } = userClient({
      data: started({ abandoned_provider_subscription_ids: ["sub_OLD"] }),
      error: null,
    });
    createSubscription.mockResolvedValue({ id: "sub_NEW" } as never);

    const checkout = await startCheckout(client, BUSINESS, INPUT, provider);
    expect(rpc).toHaveBeenCalledWith("start_subscription_checkout", {
      p_tenant_id: "t-1",
      p_plan_key: "growth",
      p_billing_cycle: "monthly",
    });
    expect(ensureProviderPlan).toHaveBeenCalledWith(provider, {
      cycle: "monthly",
      amountMinor: 141364,
      currency: "INR",
    });
    expect(createSubscription).toHaveBeenCalledWith({
      planId: "plan_X",
      totalCount: 120,
      notes: { tenant_id: "t-1", change_id: "chg-1" },
    });
    expect(createSubscription.mock.calls[0]?.[0]).not.toHaveProperty("startAt");
    expect(adminRpc).toHaveBeenCalledWith("attach_checkout_subscription", {
      p_change_id: "chg-1",
      p_provider_plan_id: "plan_X",
      p_provider_subscription_id: "sub_NEW",
    });
    expect(cancelSubscription).toHaveBeenCalledWith("sub_OLD", { atCycleEnd: false });
    expect(checkout).toMatchObject({
      kind: "subscribe",
      changeId: "chg-1",
      keyId: "rzp_test_abc",
      subscriptionId: "sub_NEW",
      planName: "Growth",
      total: 1413.64,
      prefill: { name: "Glow Salon", email: "owner@example.com" },
    });
  });

  it("starts a scheduled change's subscription when the paid period ends", async () => {
    const startsAt = "2027-01-16T00:00:00+00:00";
    const { client } = userClient({
      data: started({ kind: "scheduled", starts_at: startsAt }),
      error: null,
    });
    createSubscription.mockResolvedValue({ id: "sub_LATER" } as never);

    const checkout = await startCheckout(client, BUSINESS, INPUT, provider);
    expect(createSubscription).toHaveBeenCalledWith({
      planId: "plan_X",
      totalCount: 120,
      startAt: new Date(startsAt),
      notes: { tenant_id: "t-1", change_id: "chg-1" },
    });
    expect(checkout).toMatchObject({ kind: "scheduled", startsAt, subscriptionId: "sub_LATER" });
  });

  it("answers an upgrade with the credit it expects to refund", async () => {
    const { client } = userClient({
      data: started({ kind: "upgrade", credit_estimate: 480 }),
      error: null,
    });
    createSubscription.mockResolvedValue({ id: "sub_UP" } as never);
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).resolves.toMatchObject({
      kind: "upgrade",
      startsAt: null,
      creditEstimate: 480,
    });
    expect(createSubscription.mock.calls[0]?.[0]).not.toHaveProperty("startAt");
  });

  it("reopens the same checkout without asking Razorpay again", async () => {
    const { client } = userClient({
      data: started({ reused: true, provider_subscription_id: "sub_SAME" }),
      error: null,
    });
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).resolves.toMatchObject({
      subscriptionId: "sub_SAME",
    });
    expect(ensureProviderPlan).not.toHaveBeenCalled();
    expect(createSubscription).not.toHaveBeenCalled();
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it("runs ten yearly cycles", async () => {
    const { client } = userClient({
      data: started({ billing_cycle: "yearly", total: 14136.4 }),
      error: null,
    });
    createSubscription.mockResolvedValue({ id: "sub_Y" } as never);
    await startCheckout(client, BUSINESS, { ...INPUT, billingCycle: "yearly" }, provider);
    expect(ensureProviderPlan).toHaveBeenCalledWith(provider, {
      cycle: "yearly",
      amountMinor: 1413640,
      currency: "INR",
    });
    expect(createSubscription).toHaveBeenCalledWith(expect.objectContaining({ totalCount: 10 }));
  });

  it("reports a refusal from Razorpay as a server error", async () => {
    const { client } = userClient({ data: started(), error: null });
    createSubscription.mockRejectedValue(new Error("Razorpay is down"));
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).rejects.toMatchObject({
      code: "INTERNAL",
    });
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it("cancels the new Razorpay subscription when it can't be saved", async () => {
    const { client } = userClient({ data: started(), error: null });
    createSubscription.mockResolvedValue({ id: "sub_NEW" } as never);
    adminRpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "checkout not found, or already started" },
    });
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(cancelSubscription).toHaveBeenCalledWith("sub_NEW", { atCycleEnd: false });
  });

  it("doesn't fail when an abandoned subscription can't be cancelled", async () => {
    const { client } = userClient({
      data: started({
        reused: true,
        provider_subscription_id: "sub_SAME",
        abandoned_provider_subscription_ids: ["sub_OLD"],
      }),
      error: null,
    });
    cancelSubscription.mockRejectedValue(new Error("already cancelled"));
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).resolves.toMatchObject({
      subscriptionId: "sub_SAME",
    });
  });

  it("refuses the plan the business already has", async () => {
    const { client } = userClient({
      data: null,
      error: { code: "MZ008", message: "you are on this plan already" },
    });
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "You are on this plan already.",
    });
    expect(createSubscription).not.toHaveBeenCalled();
  });

  it("refuses a plan the business has outgrown, saying which counts are over", async () => {
    const over = [{ metric: "staff", name: "Staff", used: 7, limit: 5 }];
    const { client } = userClient({
      data: null,
      error: {
        code: "MZ026",
        message: "your business uses more than the Starter plan allows",
        details: JSON.stringify(over),
      },
    });
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Your business uses more than the Starter plan allows. Reduce it first.",
      details: { overLimits: over },
    });
    expect(createSubscription).not.toHaveBeenCalled();
  });

  it("still refuses an outgrown plan when the details can't be read", async () => {
    const { client } = userClient({
      data: null,
      error: {
        code: "MZ026",
        message: "your business uses more than the Starter plan allows",
        details: "?",
      },
    });
    await expect(startCheckout(client, BUSINESS, INPUT, provider)).rejects.toMatchObject({
      code: "CONFLICT",
      details: { overLimits: [] },
    });
  });
});

describe("verifyCheckoutPayment", () => {
  const RESPONSE = { subscriptionId: "sub_NEW", paymentId: "pay_1", signature: "a".repeat(64) };

  it("checks the signature of the business's own checkout", async () => {
    const { client, filters } = userClient(null, { status: "pending" });
    verifyCheckout.mockReturnValue(true);
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).resolves.toEqual({
      status: "pending",
    });
    expect(filters).toEqual([
      ["tenant_id", "t-1"],
      ["provider", "razorpay"],
      ["provider_subscription_id", "sub_NEW"],
    ]);
    expect(verifyCheckout).toHaveBeenCalledWith(RESPONSE);
  });

  it("says when the webhook has already activated the plan", async () => {
    const { client } = userClient(null, { status: "paid" });
    verifyCheckout.mockReturnValue(true);
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).resolves.toEqual({
      status: "paid",
    });
  });

  it("records the owner's authorisation of a scheduled change", async () => {
    const { client } = userClient(null, { status: "pending", kind: "scheduled" });
    verifyCheckout.mockReturnValue(true);
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).resolves.toEqual({
      status: "scheduled",
    });
    expect(confirmScheduledChange).toHaveBeenCalledWith(provider, "sub_NEW");
  });

  it("leaves a scheduled change the database won't confirm as pending", async () => {
    const { client } = userClient(null, { status: "pending", kind: "scheduled" });
    verifyCheckout.mockReturnValue(true);
    confirmScheduledChange.mockResolvedValue({ status: "ignored" });
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).resolves.toEqual({
      status: "pending",
    });
  });

  it("confirms nothing on a response Razorpay didn't sign", async () => {
    const { client } = userClient(null, { status: "pending", kind: "scheduled" });
    verifyCheckout.mockReturnValue(false);
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(confirmScheduledChange).not.toHaveBeenCalled();
  });

  it("refuses another business's checkout", async () => {
    const { client } = userClient(null, null);
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(verifyCheckout).not.toHaveBeenCalled();
  });

  it("refuses a response Razorpay didn't sign", async () => {
    const { client } = userClient(null, { status: "pending" });
    verifyCheckout.mockReturnValue(false);
    await expect(verifyCheckoutPayment(client, "t-1", RESPONSE, provider)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
  });
});
