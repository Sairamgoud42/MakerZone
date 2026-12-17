import { beforeEach, describe, expect, it, vi } from "vitest";

const getPaymentProvider = vi.hoisted(() => vi.fn());
vi.mock("@/services/payments", () => ({ getPaymentProvider }));

import { getOnlinePayments, onlinePaymentsEnabled } from "./online-payments";

/** The live subscription, as the page reads it. */
interface Live {
  provider: string;
  status: string;
  cancel_at_period_end?: boolean;
}
interface Tables {
  live?: Live | null;
  scheduled?: Record<string, unknown> | null;
  payments?: unknown[];
  refunds?: unknown[];
  documents?: unknown[];
}

/** The caller's client: each table answers its rows; calls are recorded by table. */
function client({
  live = null,
  scheduled = null,
  payments = [],
  refunds = [],
  documents = [],
}: Tables = {}) {
  const calls: Record<string, unknown[][]> = {};
  const single: Record<string, unknown> = {
    subscriptions: live && { cancel_at_period_end: false, ...live },
    subscription_changes: scheduled,
  };
  const many: Record<string, unknown[]> = {
    subscription_payments: payments,
    subscription_refunds: refunds,
    subscription_invoices: documents,
  };
  const from = (table: string) => {
    const record = (name: string, ...args: unknown[]) => {
      (calls[`${table}.${name}`] ??= []).push(args);
      return query;
    };
    const query = {
      select: (...a: unknown[]) => record("select", ...a),
      eq: (...a: unknown[]) => record("eq", ...a),
      in: (...a: unknown[]) => record("in", ...a),
      not: (...a: unknown[]) => record("not", ...a),
      order: (...a: unknown[]) => record("order", ...a),
      limit: (...a: unknown[]) => record("limit", ...a),
      maybeSingle: async () => ({ data: single[table] ?? null, error: null }),
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: many[table] ?? [], error: null }),
    };
    return query;
  };
  return { client: { from } as never, calls };
}

const SCHEDULED = {
  lines: [
    { type: "plan", key: "starter", name: "Starter", amount: 499 },
    { type: "module", key: "inventory", name: "Inventory", amount: 199 },
  ],
  billing_cycle: "monthly",
  starts_at: "2027-01-16T00:00:00+00:00",
  total: 823.64,
  currency: "INR",
};

beforeEach(() => getPaymentProvider.mockReset().mockReturnValue({ name: "razorpay" }));

describe("onlinePaymentsEnabled", () => {
  it("follows the provider configuration", () => {
    expect(onlinePaymentsEnabled()).toBe(true);
    getPaymentProvider.mockReturnValue(null);
    expect(onlinePaymentsEnabled()).toBe(false);
  });
});

describe("getOnlinePayments", () => {
  it("lists the business's recent payments and refunds, newest first", async () => {
    const { client: c, calls } = client({
      live: { provider: "manual", status: "trialing" },
      payments: [
        {
          id: "p-1",
          amount: "1178.82",
          currency: "INR",
          method: "upi",
          paid_at: "2027-01-01T00:00:00Z",
          period_end: "2027-02-01T00:00:00Z",
        },
      ],
      refunds: [
        {
          id: "r-1",
          payment_id: "p-0",
          amount: "312.50",
          currency: "INR",
          status: "processed",
          created_at: "2027-01-01T00:00:10Z",
          processed_at: "2027-01-01T00:00:20Z",
        },
      ],
    });
    await expect(getOnlinePayments(c, "t-1")).resolves.toEqual({
      enabled: true,
      payingOnline: false,
      provider: "manual",
      scheduledChange: null,
      payments: [
        {
          id: "p-1",
          amount: 1178.82,
          currency: "INR",
          method: "upi",
          paidAt: "2027-01-01T00:00:00Z",
          paidUntil: "2027-02-01T00:00:00Z",
          invoice: null,
        },
      ],
      refunds: [
        {
          id: "r-1",
          amount: 312.5,
          currency: "INR",
          status: "processed",
          createdAt: "2027-01-01T00:00:10Z",
          processedAt: "2027-01-01T00:00:20Z",
          creditNote: null,
        },
      ],
    });
    expect(calls["subscription_payments.eq"]).toEqual([["tenant_id", "t-1"]]);
    expect(calls["subscription_payments.order"]).toEqual([["paid_at", { ascending: false }]]);
    expect(calls["subscription_refunds.eq"]).toEqual([["tenant_id", "t-1"]]);
    expect(calls["subscription_refunds.order"]).toEqual([["created_at", { ascending: false }]]);
    expect(calls["subscriptions.eq"]).toEqual([["tenant_id", "t-1"]]);
    // The documents of the payments listed and of those refunded from.
    expect(calls["subscription_invoices.eq"]).toEqual([["tenant_id", "t-1"]]);
    expect(calls["subscription_invoices.in"]).toEqual([["payment_id", ["p-1", "p-0"]]]);
  });

  it("links each payment to its invoice and each refund to its credit note", async () => {
    const { client: c } = client({
      payments: [
        {
          id: "p-1",
          amount: 1178.82,
          currency: "INR",
          method: null,
          paid_at: "x",
          period_end: null,
        },
        {
          id: "p-2",
          amount: 1178.82,
          currency: "INR",
          method: null,
          paid_at: "y",
          period_end: null,
        },
      ],
      refunds: [
        {
          id: "r-1",
          payment_id: "p-1",
          amount: 118,
          currency: "INR",
          status: "processed",
          created_at: "z",
          processed_at: "z",
        },
      ],
      documents: [
        {
          id: "i-1",
          kind: "invoice",
          number: "MZ/26-27/00001",
          payment_id: "p-1",
          refund_id: null,
        },
        {
          id: "c-1",
          kind: "credit_note",
          number: "MZCN/26-27/0001",
          payment_id: "p-1",
          refund_id: "r-1",
        },
      ],
    });
    const online = await getOnlinePayments(c, "t-1");
    expect(online.payments.map((p) => p.invoice)).toEqual([
      { id: "i-1", number: "MZ/26-27/00001" },
      // Not issued yet.
      null,
    ]);
    expect(online.refunds[0].creditNote).toEqual({ id: "c-1", number: "MZCN/26-27/0001" });
  });

  it("doesn't look for documents without payments", async () => {
    const { client: c, calls } = client();
    await getOnlinePayments(c, "t-1");
    expect(calls["subscription_invoices.select"]).toBeUndefined();
  });

  it("says which change waits for the period end", async () => {
    const { client: c, calls } = client({
      live: { provider: "razorpay", status: "active" },
      scheduled: SCHEDULED,
    });
    await expect(getOnlinePayments(c, "t-1")).resolves.toMatchObject({
      scheduledChange: {
        planName: "Starter",
        billingCycle: "monthly",
        startsAt: "2027-01-16T00:00:00+00:00",
        total: 823.64,
        currency: "INR",
      },
    });
    // Only one the owner authorised: an open checkout isn't a change yet.
    expect(calls["subscription_changes.eq"]).toEqual([
      ["tenant_id", "t-1"],
      ["kind", "scheduled"],
      ["status", "pending"],
    ]);
    expect(calls["subscription_changes.not"]).toEqual([["authorized_at", "is", null]]);
  });

  it("leaves out a change it can't read", async () => {
    const read = (scheduled: Record<string, unknown>) =>
      getOnlinePayments(client({ scheduled }).client, "t-1").then((o) => o.scheduledChange);
    await expect(read({ ...SCHEDULED, lines: [] })).resolves.toBeNull();
    await expect(read({ ...SCHEDULED, billing_cycle: "weekly" })).resolves.toBeNull();
    await expect(read({ ...SCHEDULED, starts_at: null })).resolves.toBeNull();
  });

  it("knows a business that already pays online and renews", async () => {
    const paying = (live: Live | null) =>
      getOnlinePayments(client({ live }).client, "t-1").then((online) => online.payingOnline);

    await expect(paying({ provider: "razorpay", status: "active" })).resolves.toBe(true);
    await expect(paying({ provider: "manual", status: "active" })).resolves.toBe(false);
    await expect(paying(null)).resolves.toBe(false);
  });

  it("lets a business pay again when a renewal failed or it was cancelled at Razorpay", async () => {
    const paying = (live: Live) =>
      getOnlinePayments(client({ live }).client, "t-1").then((online) => online.payingOnline);

    await expect(paying({ provider: "razorpay", status: "past_due" })).resolves.toBe(false);
    await expect(paying({ provider: "razorpay", status: "grace" })).resolves.toBe(false);
    await expect(
      paying({ provider: "razorpay", status: "active", cancel_at_period_end: true }),
    ).resolves.toBe(false);
  });
});
