import { beforeEach, describe, expect, it, vi } from "vitest";

const adminRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: adminRpc }) }));

import type { PaymentProvider, ProviderEvent, ProviderSubscription } from "@/services/payments";

import {
  cancelSubscription,
  confirmScheduledChange,
  processPlanChanges,
  processRefunds,
  resumeSubscription,
  subscriptionAuthenticatedHandler,
} from "./plan-changes";
import { WEBHOOK_HANDLERS } from "./webhooks";

const cancel = vi.fn<PaymentProvider["cancelSubscription"]>();
const refund = vi.fn<PaymentProvider["refund"]>();
const listRefunds = vi.fn<PaymentProvider["listRefunds"]>();
const provider = {
  name: "razorpay",
  cancelSubscription: cancel,
  refund,
  listRefunds,
} as unknown as PaymentProvider;

/** Admin rpc answers by function name; anything else answers nothing. */
let answers: Record<string, { data: unknown; error: unknown }> = {};
const ok = (data: unknown) => ({ data, error: null });

/** The caller's client (cancel and resume run as the owner). */
function userClient(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => result);
  return { client: { rpc } as never, rpc };
}

beforeEach(() => {
  answers = {};
  adminRpc.mockReset().mockImplementation(async (fn: string) => answers[fn] ?? ok(null));
  cancel.mockReset().mockResolvedValue({} as never);
  refund.mockReset();
  listRefunds.mockReset().mockResolvedValue([]);
});

const calls = (fn: string) => adminRpc.mock.calls.filter(([name]) => name === fn);

describe("confirmScheduledChange", () => {
  it("stops the current subscription renewing and cancels the change it replaces", async () => {
    answers.confirm_scheduled_change = ok({
      status: "confirmed",
      first: true,
      tenant_id: "t-1",
      change_id: "chg-2",
      subscription_id: "s-1",
      stop_provider_subscription_id: "sub_NOW",
      cancel_provider_subscription_ids: ["sub_EARLIER_CHOICE"],
    });

    await expect(confirmScheduledChange(provider, "sub_LATER")).resolves.toMatchObject({
      status: "confirmed",
    });
    expect(adminRpc).toHaveBeenCalledWith("confirm_scheduled_change", {
      p_provider: "razorpay",
      p_provider_subscription_id: "sub_LATER",
    });
    expect(cancel).toHaveBeenCalledWith("sub_NOW", { atCycleEnd: true });
    expect(adminRpc).toHaveBeenCalledWith("mark_provider_cancel_requested", {
      p_subscription_id: "s-1",
      p_provider_subscription_id: "sub_NOW",
    });
    expect(cancel).toHaveBeenCalledWith("sub_EARLIER_CHOICE", { atCycleEnd: false });
  });

  it("tells the provider nothing more once it has been told", async () => {
    answers.confirm_scheduled_change = ok({
      status: "confirmed",
      first: false,
      subscription_id: "s-1",
      stop_provider_subscription_id: null,
      cancel_provider_subscription_ids: [],
    });
    await confirmScheduledChange(provider, "sub_LATER");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("does nothing for a subscription that isn't a scheduled change", async () => {
    answers.confirm_scheduled_change = ok({ status: "unknown" });
    await expect(confirmScheduledChange(provider, "sub_X")).resolves.toEqual({
      status: "unknown",
    });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("fails when the database does", async () => {
    answers.confirm_scheduled_change = { data: null, error: { code: "40001", message: "x" } };
    await expect(confirmScheduledChange(provider, "sub_LATER")).rejects.toMatchObject({
      code: "INTERNAL",
    });
  });
});

describe("subscription.authenticated", () => {
  const SUBSCRIPTION = { id: "sub_LATER" } as ProviderSubscription;
  const event = (subscription: ProviderSubscription | null = SUBSCRIPTION): ProviderEvent => ({
    id: "evt_1",
    type: "subscription.authenticated",
    createdAt: new Date(),
    subscription,
    payment: null,
    payload: {},
  });
  const handler = subscriptionAuthenticatedHandler(() => provider);

  it("is registered", () => {
    expect(WEBHOOK_HANDLERS["subscription.authenticated"]).toBeTypeOf("function");
  });

  it("confirms a scheduled change", async () => {
    answers.confirm_scheduled_change = ok({ status: "confirmed", first: true });
    await expect(handler(event())).resolves.toBeUndefined();
  });

  it("ignores any other subscription, or no provider", async () => {
    answers.confirm_scheduled_change = ok({ status: "ignored" });
    await expect(handler(event())).resolves.toBe("ignored");
    await expect(handler(event(null))).resolves.toBe("ignored");
    await expect(subscriptionAuthenticatedHandler(() => null)(event())).resolves.toBe("ignored");
  });
});

describe("cancelSubscription", () => {
  const CANCELLED = {
    status: "cancelled",
    subscription_id: "s-1",
    ends_at: "2027-02-01T00:00:00+00:00",
    provider: "razorpay",
    stop_provider_subscription_id: "sub_NOW",
    cancel_provider_subscription_ids: ["sub_LATER"],
  };

  it("cancels at the period end and tells Razorpay not to renew", async () => {
    const { client, rpc } = userClient(ok(CANCELLED));
    await expect(cancelSubscription(client, "t-1", provider)).resolves.toEqual({
      endsAt: "2027-02-01T00:00:00+00:00",
    });
    expect(rpc).toHaveBeenCalledWith("cancel_subscription", { p_tenant_id: "t-1" });
    expect(cancel).toHaveBeenCalledWith("sub_NOW", { atCycleEnd: true });
    expect(calls("mark_provider_cancel_requested")).toHaveLength(1);
    expect(cancel).toHaveBeenCalledWith("sub_LATER", { atCycleEnd: false });
  });

  it("tells no provider about a plan paid by hand", async () => {
    const { client } = userClient(
      ok({
        ...CANCELLED,
        provider: "manual",
        stop_provider_subscription_id: null,
        cancel_provider_subscription_ids: [],
      }),
    );
    await cancelSubscription(client, "t-1", provider);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("is still cancelled when Razorpay can't be told (the hourly job tells it)", async () => {
    const { client } = userClient(ok(CANCELLED));
    cancel.mockRejectedValue(new Error("Razorpay is down"));
    await expect(cancelSubscription(client, "t-1", provider)).resolves.toEqual({
      endsAt: CANCELLED.ends_at,
    });
    expect(calls("mark_provider_cancel_requested")).toHaveLength(0);
  });

  it("refuses when there is no paid plan", async () => {
    const { client } = userClient({
      data: null,
      error: { code: "MZ008", message: "there is no paid plan to cancel" },
    });
    await expect(cancelSubscription(client, "t-1", provider)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "There is no paid plan to cancel.",
    });
  });
});

describe("resumeSubscription", () => {
  it("undoes the cancellation", async () => {
    const { client, rpc } = userClient(ok(null));
    await resumeSubscription(client, "t-1");
    expect(rpc).toHaveBeenCalledWith("resume_subscription", { p_tenant_id: "t-1" });
  });

  it("says why it can't", async () => {
    const { client } = userClient({
      data: null,
      error: { code: "MZ008", message: "there is no cancellation to undo" },
    });
    await expect(resumeSubscription(client, "t-1")).rejects.toMatchObject({
      code: "CONFLICT",
      message: "There is no cancellation to undo.",
    });
  });
});

describe("processRefunds", () => {
  const CLAIMED = {
    id: "r-1",
    tenant_id: "t-1",
    provider: "razorpay",
    provider_payment_id: "pay_1",
    amount: "312.50",
    currency: "INR",
    attempts: 1,
  };

  it("refunds the credit in paise, tagged with our id", async () => {
    answers.claim_subscription_refunds = ok([CLAIMED]);
    answers.finish_subscription_refund = ok({ status: "processed" });
    refund.mockResolvedValue({ id: "rfnd_1" } as never);

    await expect(processRefunds(provider, ["r-1"])).resolves.toEqual({
      processed: 1,
      retrying: 0,
      failed: 0,
    });
    expect(adminRpc).toHaveBeenCalledWith("claim_subscription_refunds", { p_ids: ["r-1"] });
    expect(listRefunds).toHaveBeenCalledWith("pay_1");
    expect(refund).toHaveBeenCalledWith("pay_1", {
      amountMinor: 31250,
      notes: { refund_id: "r-1", reason: "upgrade_credit" },
    });
    expect(adminRpc).toHaveBeenCalledWith("finish_subscription_refund", {
      p_refund_id: "r-1",
      p_provider_refund_id: "rfnd_1",
    });
  });

  it("doesn't refund twice: one already sent is recorded instead", async () => {
    answers.claim_subscription_refunds = ok([CLAIMED]);
    answers.finish_subscription_refund = ok({ status: "processed" });
    listRefunds.mockResolvedValue([
      { id: "rfnd_other", paymentId: "pay_1", amountMinor: 100, status: "processed", notes: {} },
      {
        id: "rfnd_0",
        paymentId: "pay_1",
        amountMinor: 31250,
        status: "processed",
        notes: { refund_id: "r-1" },
      },
    ]);

    await processRefunds(provider);
    expect(adminRpc).toHaveBeenCalledWith("claim_subscription_refunds", {});
    expect(refund).not.toHaveBeenCalled();
    expect(adminRpc).toHaveBeenCalledWith("finish_subscription_refund", {
      p_refund_id: "r-1",
      p_provider_refund_id: "rfnd_0",
    });
  });

  it("records a refusal, to retry or give up on", async () => {
    answers.claim_subscription_refunds = ok([CLAIMED, { ...CLAIMED, id: "r-2", attempts: 8 }]);
    refund.mockRejectedValue(new Error("insufficient balance"));
    adminRpc.mockImplementation(async (fn: string, args: { p_refund_id?: string }) => {
      if (fn === "finish_subscription_refund") {
        return ok({ status: args.p_refund_id === "r-2" ? "failed" : "pending" });
      }
      return answers[fn] ?? ok(null);
    });

    await expect(processRefunds(provider)).resolves.toEqual({
      processed: 0,
      retrying: 1,
      failed: 1,
    });
    expect(adminRpc).toHaveBeenCalledWith("finish_subscription_refund", {
      p_refund_id: "r-1",
      p_error: "insufficient balance",
    });
  });

  it("leaves another provider's refund to it", async () => {
    answers.claim_subscription_refunds = ok([{ ...CLAIMED, provider: "stripe" }]);
    answers.finish_subscription_refund = ok({ status: "pending" });
    await processRefunds(provider);
    expect(listRefunds).not.toHaveBeenCalled();
    expect(adminRpc).toHaveBeenCalledWith("finish_subscription_refund", {
      p_refund_id: "r-1",
      p_error: "no stripe provider configured",
    });
  });

  it("fails when the claim does", async () => {
    answers.claim_subscription_refunds = { data: null, error: { code: "40001", message: "x" } };
    await expect(processRefunds(provider)).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("processPlanChanges", () => {
  it("does nothing without a payment provider", async () => {
    await expect(processPlanChanges(null)).resolves.toEqual({
      stopped: 0,
      refunds: { processed: 0, retrying: 0, failed: 0 },
    });
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it("stops the renewals still owed, then sends the refunds due", async () => {
    answers.subscriptions_to_stop = ok([
      {
        subscription_id: "s-1",
        tenant_id: "t-1",
        provider: "razorpay",
        provider_subscription_id: "sub_1",
      },
      {
        subscription_id: "s-2",
        tenant_id: "t-2",
        provider: "razorpay",
        provider_subscription_id: "sub_2",
      },
      {
        subscription_id: "s-3",
        tenant_id: "t-3",
        provider: "stripe",
        provider_subscription_id: "x_3",
      },
    ]);
    answers.claim_subscription_refunds = ok([]);
    cancel.mockImplementation(async (id) => {
      if (id === "sub_2") throw new Error("Razorpay is down");
      return {} as never;
    });

    await expect(processPlanChanges(provider)).resolves.toEqual({
      stopped: 1,
      refunds: { processed: 0, retrying: 0, failed: 0 },
    });
    expect(cancel).toHaveBeenCalledWith("sub_1", { atCycleEnd: true });
    expect(cancel).toHaveBeenCalledWith("sub_2", { atCycleEnd: true });
    expect(cancel).not.toHaveBeenCalledWith("x_3", expect.anything());
    expect(calls("mark_provider_cancel_requested")).toEqual([
      [
        "mark_provider_cancel_requested",
        { p_subscription_id: "s-1", p_provider_subscription_id: "sub_1" },
      ],
    ]);
    expect(calls("claim_subscription_refunds")).toHaveLength(1);
  });
});
