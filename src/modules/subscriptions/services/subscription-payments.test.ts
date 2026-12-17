import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const processRefunds = vi.hoisted(() => vi.fn());
const issueInvoicesQuietly = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("./plan-changes", () => ({ processRefunds }));
vi.mock("./invoices", () => ({ issueInvoicesQuietly }));

import type {
  PaymentProvider,
  ProviderEvent,
  ProviderPayment,
  ProviderSubscription,
} from "@/services/payments";

import { applySubscriptionPayment, subscriptionChargedHandler } from "./subscription-payments";

const SUBSCRIPTION = {
  id: "sub_1",
  status: "active",
  planId: "plan_1",
  currentStart: new Date("2027-01-01T00:00:00Z"),
  currentEnd: new Date("2027-02-01T00:00:00Z"),
  chargeAt: null,
  shortUrl: null,
  paidCount: 1,
  totalCount: 120,
  notes: {},
} satisfies ProviderSubscription;
const PAYMENT = {
  id: "pay_1",
  amountMinor: 141364,
  currency: "INR",
  status: "captured",
  method: "upi",
  invoiceId: "inv_1",
  orderId: null,
  error: null,
  createdAt: new Date("2027-01-01T00:00:05Z"),
} satisfies ProviderPayment;
const event = (overrides: Partial<ProviderEvent> = {}): ProviderEvent => ({
  id: "evt_1",
  type: "subscription.charged",
  createdAt: new Date(),
  subscription: SUBSCRIPTION,
  payment: PAYMENT,
  payload: {},
  ...overrides,
});

const cancelSubscription = vi.fn<PaymentProvider["cancelSubscription"]>();
const provider = { name: "razorpay", cancelSubscription } as unknown as PaymentProvider;
const handler = subscriptionChargedHandler(() => provider);

beforeEach(() => {
  rpc.mockReset();
  cancelSubscription.mockReset().mockResolvedValue({} as never);
  processRefunds.mockReset().mockResolvedValue({ processed: 1, retrying: 0, failed: 0 });
  issueInvoicesQuietly.mockReset().mockResolvedValue(undefined);
});

describe("applySubscriptionPayment", () => {
  it("sends the payment in rupees and the period Razorpay charged for", async () => {
    rpc.mockResolvedValue({ data: { status: "applied", kind: "subscribed" }, error: null });
    await expect(applySubscriptionPayment("razorpay", SUBSCRIPTION, PAYMENT)).resolves.toEqual({
      status: "applied",
      kind: "subscribed",
    });
    expect(rpc).toHaveBeenCalledWith("apply_subscription_payment", {
      p_provider: "razorpay",
      p_subscription: {
        id: "sub_1",
        current_start: "2027-01-01T00:00:00.000Z",
        current_end: "2027-02-01T00:00:00.000Z",
      },
      p_payment: {
        id: "pay_1",
        amount: 1413.64,
        currency: "INR",
        method: "upi",
        invoice_id: "inv_1",
        paid_at: "2027-01-01T00:00:05.000Z",
      },
    });
  });
});

describe("subscription.charged", () => {
  it("applies the payment", async () => {
    rpc.mockResolvedValue({
      data: { status: "applied", kind: "renewed", tenant_id: "t-1", subscription_id: "s-1" },
      error: null,
    });
    await expect(handler(event())).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(cancelSubscription).not.toHaveBeenCalled();
    // Its GST invoice (Task 9.5).
    expect(issueInvoicesQuietly).toHaveBeenCalledWith(
      expect.objectContaining({ provider_payment_id: "pay_1", tenant_id: "t-1" }),
    );
  });

  it("issues the invoice of a payment recorded before too (a retry after it failed)", async () => {
    rpc.mockResolvedValue({ data: { status: "duplicate" }, error: null });
    await expect(handler(event())).resolves.toBeUndefined();
    expect(issueInvoicesQuietly).toHaveBeenCalledOnce();
  });

  it("ignores an event without a captured payment", async () => {
    await expect(handler(event({ payment: null }))).resolves.toBe("ignored");
    await expect(handler(event({ payment: { ...PAYMENT, status: "failed" } }))).resolves.toBe(
      "ignored",
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it("ignores a subscription that wasn't made here", async () => {
    rpc.mockResolvedValue({ data: { status: "unknown" }, error: null });
    await expect(handler(event())).resolves.toBe("ignored");
    expect(issueInvoicesQuietly).not.toHaveBeenCalled();
  });

  it("cancels the Razorpay subscription the business paid through before", async () => {
    rpc.mockResolvedValue({
      data: { status: "applied", kind: "subscribed", replaced_provider_subscription_id: "sub_OLD" },
      error: null,
    });
    await expect(handler(event())).resolves.toBeUndefined();
    expect(cancelSubscription).toHaveBeenCalledWith("sub_OLD", { atCycleEnd: false });
  });

  it("still succeeds when that cancellation fails (the payment is recorded)", async () => {
    rpc.mockResolvedValue({
      data: { status: "applied", kind: "subscribed", replaced_provider_subscription_id: "sub_OLD" },
      error: null,
    });
    cancelSubscription.mockRejectedValue(new Error("Razorpay is down"));
    await expect(handler(event())).resolves.toBeUndefined();
    await expect(subscriptionChargedHandler(() => null)(event())).resolves.toBeUndefined();
  });

  it("cancels the other checkouts the payment made pointless", async () => {
    rpc.mockResolvedValue({
      data: {
        status: "applied",
        kind: "subscribed",
        change_kind: "upgrade",
        replaced_provider_subscription_id: "sub_OLD",
        cancel_provider_subscription_ids: ["sub_LATER"],
      },
      error: null,
    });
    await expect(handler(event())).resolves.toBeUndefined();
    expect(cancelSubscription).toHaveBeenCalledWith("sub_OLD", { atCycleEnd: false });
    expect(cancelSubscription).toHaveBeenCalledWith("sub_LATER", { atCycleEnd: false });
    expect(processRefunds).not.toHaveBeenCalled();
  });

  it("refunds an upgrade's credit straight away", async () => {
    rpc.mockResolvedValue({
      data: { status: "applied", kind: "subscribed", change_kind: "upgrade", refund_id: "r-1" },
      error: null,
    });
    await expect(handler(event())).resolves.toBeUndefined();
    expect(processRefunds).toHaveBeenCalledWith(provider, ["r-1"]);
    // Then the documents: the invoice, and the credit note of the refund just sent.
    expect(issueInvoicesQuietly.mock.invocationCallOrder[0]).toBeGreaterThan(
      processRefunds.mock.invocationCallOrder[0],
    );
  });

  it("still succeeds when the refund can't be sent (the hourly job retries it)", async () => {
    rpc.mockResolvedValue({
      data: { status: "applied", kind: "subscribed", change_kind: "upgrade", refund_id: "r-1" },
      error: null,
    });
    processRefunds.mockRejectedValue(new Error("database busy"));
    await expect(handler(event())).resolves.toBeUndefined();
  });

  it("leaves refunds to the hourly job without a payment provider", async () => {
    rpc.mockResolvedValue({
      data: { status: "applied", kind: "subscribed", change_kind: "upgrade", refund_id: "r-1" },
      error: null,
    });
    await expect(subscriptionChargedHandler(() => null)(event())).resolves.toBeUndefined();
    expect(processRefunds).not.toHaveBeenCalled();
    // Invoices don't need the provider.
    expect(issueInvoicesQuietly).toHaveBeenCalledOnce();
  });

  it("fails when the database does, so Razorpay sends it again", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "40001", message: "serialization" } });
    await expect(handler(event())).rejects.toMatchObject({ code: "INTERNAL" });
  });
});
