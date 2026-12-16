import { beforeEach, describe, expect, it, vi } from "vitest";

const getPaymentProvider = vi.hoisted(() => vi.fn());
vi.mock("@/services/payments", () => ({ getPaymentProvider }));

import { getOnlinePayments, onlinePaymentsEnabled } from "./online-payments";

/** The caller's client: the live subscription and the payments, by table. */
interface Live {
  provider: string;
  status: string;
  cancel_at_period_end?: boolean;
}

function client(live: Live | null, payments: unknown[] = []) {
  const calls: Record<string, unknown[][]> = {};
  const from = (table: string) => {
    const record = (name: string, ...args: unknown[]) => {
      (calls[`${table}.${name}`] ??= []).push(args);
      return query;
    };
    const query = {
      select: (...a: unknown[]) => record("select", ...a),
      eq: (...a: unknown[]) => record("eq", ...a),
      in: (...a: unknown[]) => record("in", ...a),
      order: (...a: unknown[]) => record("order", ...a),
      limit: async (...a: unknown[]) => {
        record("limit", ...a);
        return { data: payments, error: null };
      },
      maybeSingle: async () => ({
        data: live && { cancel_at_period_end: false, ...live },
        error: null,
      }),
    };
    return query;
  };
  return { client: { from } as never, calls };
}

beforeEach(() => getPaymentProvider.mockReset().mockReturnValue({ name: "razorpay" }));

describe("onlinePaymentsEnabled", () => {
  it("follows the provider configuration", () => {
    expect(onlinePaymentsEnabled()).toBe(true);
    getPaymentProvider.mockReturnValue(null);
    expect(onlinePaymentsEnabled()).toBe(false);
  });
});

describe("getOnlinePayments", () => {
  it("lists the business's recent payments, newest first", async () => {
    const { client: c, calls } = client({ provider: "manual", status: "trialing" }, [
      {
        id: "p-1",
        amount: "1178.82",
        currency: "INR",
        method: "upi",
        paid_at: "2027-01-01T00:00:00Z",
        period_end: "2027-02-01T00:00:00Z",
      },
    ]);
    await expect(getOnlinePayments(c, "t-1")).resolves.toEqual({
      enabled: true,
      payingOnline: false,
      provider: "manual",
      payments: [
        {
          id: "p-1",
          amount: 1178.82,
          currency: "INR",
          method: "upi",
          paidAt: "2027-01-01T00:00:00Z",
          paidUntil: "2027-02-01T00:00:00Z",
        },
      ],
    });
    expect(calls["subscription_payments.eq"]).toEqual([["tenant_id", "t-1"]]);
    expect(calls["subscription_payments.order"]).toEqual([["paid_at", { ascending: false }]]);
    expect(calls["subscriptions.eq"]).toEqual([["tenant_id", "t-1"]]);
  });

  it("knows a business that already pays online and renews", async () => {
    const paying = (live: Live | null) =>
      getOnlinePayments(client(live).client, "t-1").then((online) => online.payingOnline);

    await expect(paying({ provider: "razorpay", status: "active" })).resolves.toBe(true);
    await expect(paying({ provider: "manual", status: "active" })).resolves.toBe(false);
    await expect(paying(null)).resolves.toBe(false);
  });

  it("lets a business pay again when a renewal failed or it was cancelled at Razorpay", async () => {
    const paying = (live: Live) =>
      getOnlinePayments(client(live).client, "t-1").then((online) => online.payingOnline);

    await expect(paying({ provider: "razorpay", status: "past_due" })).resolves.toBe(false);
    await expect(paying({ provider: "razorpay", status: "grace" })).resolves.toBe(false);
    await expect(
      paying({ provider: "razorpay", status: "active", cancel_at_period_end: true }),
    ).resolves.toBe(false);
  });
});
