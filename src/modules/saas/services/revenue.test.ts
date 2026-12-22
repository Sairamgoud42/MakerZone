import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { listPaymentsQuerySchema, revenueQuerySchema } from "../validations";
import { getRevenue, listPayments } from "./revenue";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const payment = {
  id: "p-1",
  paid_at: "2026-12-01T10:00:00+00:00",
  amount: 1767.64,
  currency: "INR",
  method: "card",
  provider: "razorpay",
  provider_payment_id: "pay_1",
  period_start: "2026-12-11T00:00:00+00:00",
  period_end: "2027-01-11T00:00:00+00:00",
  business: { id: "t-1", slug: "glow", name: "Glow" },
  kind: "renewal",
  plan_name: "Growth",
  billing_cycle: "monthly",
  invoice: { id: "i-1", number: "MZ/26-27/00012" },
  refunds: [{ id: "r-1", amount: "100.00", status: "processed", credit_note: "MZCN/26-27/0003" }],
};

describe("listPayments", () => {
  it("passes the filters and maps the page to camelCase", async () => {
    const { rpc, client: c } = client({
      data: {
        data: [payment],
        next_cursor: "2026-12-01T10:00:00+00:00|p-1",
        summary: { payments: 4, collected: 5000, refunded: 100 },
      },
      error: null,
    });
    const page = await listPayments(
      c,
      listPaymentsQuerySchema.parse({ search: " glow ", from: "2026-12-01", limit: "10" }),
    );
    expect(rpc).toHaveBeenCalledWith("admin_list_payments", {
      p_search: "glow",
      p_from: "2026-12-01",
      p_to: undefined,
      p_limit: 10,
      p_cursor: undefined,
    });
    expect(page.nextCursor).toBe("2026-12-01T10:00:00+00:00|p-1");
    expect(page.summary).toEqual({ payments: 4, collected: 5000, refunded: 100 });
    expect(page.data[0]).toMatchObject({
      paidAt: "2026-12-01T10:00:00+00:00",
      providerPaymentId: "pay_1",
      planName: "Growth",
      billingCycle: "monthly",
      invoice: { number: "MZ/26-27/00012" },
      refunds: [{ amount: 100, status: "processed", creditNote: "MZCN/26-27/0003" }],
    });
  });

  it("turns the database's invalid request into a validation error", async () => {
    const { client: c } = client({
      data: null,
      error: { code: "MZ011", message: "invalid cursor" },
    });
    await expect(
      listPayments(c, listPaymentsQuerySchema.parse({ cursor: "nonsense" })),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("maps a refusal and refuses an unexpected shape", async () => {
    const refused = client({ data: null, error: { code: "42501", message: "admins only" } });
    await expect(
      listPayments(refused.client, listPaymentsQuerySchema.parse({})),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const odd = client({ data: { data: "nope" }, error: null });
    await expect(listPayments(odd.client, listPaymentsQuerySchema.parse({}))).rejects.toMatchObject(
      {
        code: "INTERNAL",
      },
    );
  });
});

describe("listPaymentsQuerySchema", () => {
  it("defaults the page size and checks the dates", () => {
    expect(listPaymentsQuerySchema.parse({}).limit).toBe(50);
    expect(listPaymentsQuerySchema.safeParse({ from: "2026-13-01" }).success).toBe(false);
    const backwards = listPaymentsQuerySchema.safeParse({ from: "2026-12-10", to: "2026-12-01" });
    expect(backwards.success).toBe(false);
    expect(backwards.error?.issues[0]).toMatchObject({
      path: ["to"],
      message: "The start date is after the end date.",
    });
    expect(
      listPaymentsQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-01" }).success,
    ).toBe(true);
  });
});

const revenue = {
  generated_at: "2026-12-22T06:00:00Z",
  currency: "INR",
  mrr: 2497,
  arr: 29964,
  paying: 2,
  arpu: 1248.5,
  churn: { churned_30d: 1, lost_mrr_30d: 499, rate_30d: 0.3333 },
  failed_payments_30d: 1,
  plans: [{ key: "growth", name: "Growth", paying: 1, mrr: 1498 }],
  cycles: { monthly: { paying: 1, mrr: 1498 }, yearly: { paying: 1, mrr: 999 } },
  months: [
    {
      month: "2026-12",
      payments: 1,
      collected: 1767.64,
      refunded: 100,
      revenue: 1413.25,
      gst: 254.39,
      new_paying: 0,
      churned: 1,
    },
  ],
};

describe("getRevenue", () => {
  it("asks for the months and maps the answer to camelCase", async () => {
    const { rpc, client: c } = client({ data: revenue, error: null });
    const r = await getRevenue(c, revenueQuerySchema.parse({ months: "6" }));
    expect(rpc).toHaveBeenCalledWith("admin_revenue", { p_months: 6 });
    expect(r).toMatchObject({
      mrr: 2497,
      arpu: 1248.5,
      churn: { churned30d: 1, lostMrr30d: 499, rate30d: 0.3333 },
      failedPayments30d: 1,
      cycles: { yearly: { paying: 1, mrr: 999 } },
    });
    expect(r.months[0]).toEqual({
      month: "2026-12",
      payments: 1,
      collected: 1767.64,
      refunded: 100,
      revenue: 1413.25,
      gst: 254.39,
      newPaying: 0,
      churned: 1,
    });
  });

  it("keeps ARPU and the churn rate empty when nobody pays", async () => {
    const { client: c } = client({
      data: {
        ...revenue,
        paying: 0,
        arpu: null,
        churn: { churned_30d: 0, lost_mrr_30d: 0, rate_30d: null },
      },
      error: null,
    });
    const r = await getRevenue(c, revenueQuerySchema.parse({}));
    expect(r.arpu).toBeNull();
    expect(r.churn.rate30d).toBeNull();
  });

  it("is for Super Admins", async () => {
    const { client: c } = client({
      data: null,
      error: { code: "42501", message: "Super Admins only" },
    });
    await expect(getRevenue(c, revenueQuerySchema.parse({}))).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("revenueQuerySchema", () => {
  it("defaults to a year and allows up to three", () => {
    expect(revenueQuerySchema.parse({}).months).toBe(12);
    expect(revenueQuerySchema.safeParse({ months: "36" }).success).toBe(true);
    expect(revenueQuerySchema.safeParse({ months: "37" }).success).toBe(false);
    expect(revenueQuerySchema.safeParse({ months: "0" }).success).toBe(false);
  });
});
