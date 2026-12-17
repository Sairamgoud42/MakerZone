import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const recordedRows = vi.hoisted(() => ({ value: [] as { provider_payment_id: string }[] }));
const from = vi.hoisted(() => vi.fn());
const applySubscriptionPayment = vi.hoisted(() => vi.fn());
const afterSubscriptionPayment = vi.hoisted(() => vi.fn());
const confirmScheduledChange = vi.hoisted(() => vi.fn());
const applySubscriptionEvent = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc, from }) }));
vi.mock("./subscription-payments", () => ({ applySubscriptionPayment, afterSubscriptionPayment }));
vi.mock("./plan-changes", () => ({ confirmScheduledChange }));
vi.mock("./lifecycle", async (original) => ({
  ...(await original<typeof import("./lifecycle")>()),
  applySubscriptionEvent,
}));

import { logger } from "@/lib/logger";
import type {
  PaymentProvider,
  ProviderCharge,
  ProviderPayment,
  ProviderSubscription,
} from "@/services/payments";

import { reconcileSubscriptions } from "./reconciliation";

const fetchSubscription = vi.fn<PaymentProvider["fetchSubscription"]>();
const listCharges = vi.fn<PaymentProvider["listCharges"]>();
const fetchPayment = vi.fn<PaymentProvider["fetchPayment"]>();
const provider = {
  name: "razorpay",
  fetchSubscription,
  listCharges,
  fetchPayment,
} as unknown as PaymentProvider;

const subscription = (overrides: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
  id: "sub_LIVE",
  status: "active",
  planId: "plan_1",
  currentStart: new Date("2027-03-01T00:00:00Z"),
  currentEnd: new Date("2027-04-01T00:00:00Z"),
  chargeAt: new Date("2027-04-01T00:00:00Z"),
  shortUrl: null,
  paidCount: 1,
  totalCount: 120,
  notes: {},
  ...overrides,
});
const charge = (n: number): ProviderCharge => ({
  invoiceId: `inv_${n}`,
  paymentId: `pay_${n}`,
  periodStart: new Date(Date.UTC(2027, n - 1, 1)),
  periodEnd: new Date(Date.UTC(2027, n, 1)),
  paidAt: new Date(Date.UTC(2027, n - 1, 1, 0, 5)),
});
const payment = (id: string, status = "captured"): ProviderPayment => ({
  id,
  amountMinor: 141364,
  currency: "INR",
  status,
  method: "upi",
  invoiceId: null,
  orderId: null,
  error: null,
  createdAt: new Date("2027-01-01T00:05:00Z"),
});
const candidate = (overrides: Record<string, unknown> = {}) => ({
  provider_subscription_id: "sub_LIVE",
  tenant_id: "t-1",
  subscription_id: "s-1",
  change_id: null,
  change_kind: null,
  authorized: false,
  recorded: 1,
  ...overrides,
});

function due(candidates: unknown[], more = false) {
  rpc.mockImplementation(async (fn: string) =>
    fn === "provider_subscriptions_to_check"
      ? { data: { candidates, more }, error: null }
      : { data: null, error: null },
  );
}
const recorded = () => rpc.mock.calls.filter(([fn]) => fn === "record_provider_subscription_check");

beforeEach(() => {
  rpc.mockReset();
  recordedRows.value = [];
  const query = {
    select: () => query,
    eq: () => query,
    then: (resolve: (value: unknown) => void) => resolve({ data: recordedRows.value, error: null }),
  };
  from.mockReset().mockReturnValue(query);
  fetchSubscription.mockReset().mockResolvedValue(subscription());
  listCharges.mockReset().mockResolvedValue([]);
  fetchPayment.mockReset().mockImplementation(async (id) => payment(id));
  applySubscriptionPayment.mockReset().mockResolvedValue({
    status: "applied",
    kind: "renewed",
    tenant_id: "t-1",
  });
  afterSubscriptionPayment.mockReset().mockResolvedValue(undefined);
  confirmScheduledChange.mockReset().mockResolvedValue({ status: "confirmed", first: true });
  applySubscriptionEvent.mockReset().mockResolvedValue({ status: "ignored" });
});

describe("reconcileSubscriptions", () => {
  it("does nothing without a payment provider", async () => {
    await expect(reconcileSubscriptions(null)).resolves.toEqual({
      checked: 0,
      payments: 0,
      confirmed: 0,
      events: 0,
      failed: 0,
      more: false,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("asks the provider about each subscription due and records what it said", async () => {
    due([candidate()], true);

    await expect(reconcileSubscriptions(provider, 10)).resolves.toEqual({
      checked: 1,
      payments: 0,
      confirmed: 0,
      events: 0,
      failed: 0,
      more: true,
    });
    expect(rpc).toHaveBeenCalledWith("provider_subscriptions_to_check", {
      p_provider: "razorpay",
      p_limit: 10,
    });
    expect(fetchSubscription).toHaveBeenCalledWith("sub_LIVE");
    // Every payment it reports is recorded already: its invoices aren't listed.
    expect(listCharges).not.toHaveBeenCalled();
    expect(recorded()).toEqual([
      [
        "record_provider_subscription_check",
        {
          p_provider: "razorpay",
          p_provider_subscription_id: "sub_LIVE",
          p_status: "active",
          p_paid_count: 1,
        },
      ],
    ]);
  });

  it("records the payments the webhooks missed, oldest first, each for its own cycle", async () => {
    due([candidate({ recorded: 1 })]);
    fetchSubscription.mockResolvedValue(subscription({ paidCount: 4 }));
    listCharges.mockResolvedValue([charge(1), charge(2), charge(3), charge(4)]);
    recordedRows.value = [{ provider_payment_id: "pay_1" }];
    // Refunded in full at Razorpay: nothing to give the business.
    fetchPayment.mockImplementation(async (id) =>
      payment(id, id === "pay_3" ? "refunded" : "captured"),
    );
    const error = vi.spyOn(logger, "error");

    const run = await reconcileSubscriptions(provider);

    expect(run).toMatchObject({ checked: 1, payments: 2, failed: 0 });
    expect(fetchPayment.mock.calls.map(([id]) => id)).toEqual(["pay_2", "pay_3", "pay_4"]);
    expect(applySubscriptionPayment.mock.calls.map(([, sub, pay]) => [sub, pay.id])).toEqual([
      [
        expect.objectContaining({
          id: "sub_LIVE",
          currentStart: charge(2).periodStart,
          currentEnd: charge(2).periodEnd,
        }),
        "pay_2",
      ],
      [
        expect.objectContaining({
          currentStart: charge(4).periodStart,
          currentEnd: charge(4).periodEnd,
        }),
        "pay_4",
      ],
    ]);
    expect(applySubscriptionPayment.mock.calls[0]?.[0]).toBe("razorpay");
    // Then what follows a payment: replaced subscriptions, refunds, the GST invoice.
    expect(afterSubscriptionPayment).toHaveBeenCalledTimes(2);
    expect(afterSubscriptionPayment).toHaveBeenCalledWith(
      provider,
      expect.objectContaining({ status: "applied" }),
      expect.objectContaining({ tenant_id: "t-1", provider_payment_id: "pay_2" }),
    );
    // Someone should find out why the webhook didn't arrive.
    expect(error).toHaveBeenCalledWith(
      "missed subscription payment applied",
      expect.objectContaining({ provider_payment_id: "pay_4", kind: "renewed" }),
    );
    error.mockRestore();
  });

  it("uses the subscription's current cycle when the provider's invoice has none", async () => {
    due([candidate({ recorded: 0 })]);
    listCharges.mockResolvedValue([{ ...charge(1), periodStart: null, periodEnd: null }]);

    await reconcileSubscriptions(provider);

    expect(applySubscriptionPayment.mock.calls[0]?.[1]).toMatchObject({
      currentStart: new Date("2027-03-01T00:00:00Z"),
      currentEnd: new Date("2027-04-01T00:00:00Z"),
    });
  });

  it("doesn't count a payment recorded meanwhile, or one for nothing we know", async () => {
    due([candidate({ recorded: 0, provider_subscription_id: "sub_A" })]);
    fetchSubscription.mockResolvedValue(subscription({ id: "sub_A", paidCount: 2 }));
    listCharges.mockResolvedValue([charge(1), charge(2)]);
    applySubscriptionPayment
      .mockResolvedValueOnce({ status: "duplicate" })
      .mockResolvedValueOnce({ status: "unknown" });

    await expect(reconcileSubscriptions(provider)).resolves.toMatchObject({ payments: 0 });
    expect(afterSubscriptionPayment).not.toHaveBeenCalled();
  });

  it("confirms a scheduled change the owner authorised when the webhook was missed", async () => {
    due([
      candidate({
        provider_subscription_id: "sub_LATER",
        subscription_id: null,
        change_id: "chg-1",
        change_kind: "scheduled",
        recorded: 0,
      }),
      candidate({
        tenant_id: "t-2",
        provider_subscription_id: "sub_DONE",
        subscription_id: null,
        change_id: "chg-2",
        change_kind: "scheduled",
        authorized: true,
        recorded: 0,
      }),
    ]);
    fetchSubscription.mockImplementation(async (id) =>
      subscription({ id, status: "authenticated", paidCount: 0 }),
    );

    await expect(reconcileSubscriptions(provider)).resolves.toMatchObject({
      checked: 2,
      confirmed: 1,
    });
    expect(confirmScheduledChange).toHaveBeenCalledOnce();
    expect(confirmScheduledChange).toHaveBeenCalledWith(provider, "sub_LATER");
    // A checkout has no subscription for status events.
    expect(applySubscriptionEvent).not.toHaveBeenCalled();
  });

  it("applies a status the provider reports for a live subscription, as of before it asked", async () => {
    due([candidate()]);
    fetchSubscription.mockResolvedValue(subscription({ status: "cancelled" }));
    applySubscriptionEvent.mockResolvedValue({ status: "applied", from: "active", to: "active" });
    const before = Date.now();

    await expect(reconcileSubscriptions(provider)).resolves.toMatchObject({ events: 1 });
    const [providerName, id, event, at] = applySubscriptionEvent.mock.calls[0] ?? [];
    expect([providerName, id, event]).toEqual(["razorpay", "sub_LIVE", "cancelled"]);
    expect((at as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect((at as Date).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("leaves statuses that aren't events alone", async () => {
    due([candidate()]);
    fetchSubscription.mockResolvedValue(subscription({ status: "authenticated" }));

    await reconcileSubscriptions(provider);
    expect(applySubscriptionEvent).not.toHaveBeenCalled();
    expect(confirmScheduledChange).not.toHaveBeenCalled();
  });

  it("records a failed check and carries on with the others", async () => {
    due([
      candidate({ provider_subscription_id: "sub_GONE" }),
      candidate({ tenant_id: "t-2", provider_subscription_id: "sub_OK" }),
    ]);
    fetchSubscription.mockImplementation(async (id) => {
      if (id === "sub_GONE") throw new Error("The id provided does not exist");
      return subscription({ id });
    });

    await expect(reconcileSubscriptions(provider)).resolves.toMatchObject({
      checked: 2,
      failed: 1,
    });
    expect(recorded().map(([, args]) => args)).toEqual(
      expect.arrayContaining([
        {
          p_provider: "razorpay",
          p_provider_subscription_id: "sub_GONE",
          p_error: "The id provided does not exist",
        },
        expect.objectContaining({ p_provider_subscription_id: "sub_OK", p_status: "active" }),
      ]),
    );
  });

  it("checks a business's live subscription before its checkouts", async () => {
    due([
      candidate({
        provider_subscription_id: "sub_NEW",
        subscription_id: null,
        change_id: "chg-1",
        change_kind: "upgrade",
        recorded: 0,
      }),
      candidate({ provider_subscription_id: "sub_OLD" }),
    ]);

    await reconcileSubscriptions(provider);
    expect(fetchSubscription.mock.calls.map(([id]) => id)).toEqual(["sub_OLD", "sub_NEW"]);
  });

  it("fails the run only when the database can't say what is due", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "down" } });
    await expect(reconcileSubscriptions(provider)).rejects.toThrow();
  });
});
