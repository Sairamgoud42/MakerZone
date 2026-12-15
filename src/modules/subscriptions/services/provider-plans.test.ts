import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));

import type { PaymentProvider } from "@/services/payments";

import { chargeName, ensureProviderPlan } from "./provider-plans";

const createPlan = vi.fn<PaymentProvider["createPlan"]>();
const provider = { name: "razorpay", createPlan } as unknown as PaymentProvider;
const CHARGE = { cycle: "monthly", amountMinor: 117882, currency: "INR" } as const;
const KEY = {
  p_provider: "razorpay",
  p_billing_cycle: "monthly",
  p_currency: "INR",
  p_amount_minor: 117882,
};

beforeEach(() => {
  rpc.mockReset();
  createPlan.mockReset();
});

describe("chargeName", () => {
  it("says the amount and how often", () => {
    expect(chargeName(CHARGE)).toBe("₹1,178.82 a month");
    expect(chargeName({ cycle: "yearly", amountMinor: 1179000, currency: "INR" })).toBe(
      "₹11,790 a year",
    );
  });
});

describe("ensureProviderPlan", () => {
  it("reuses the plan already made for this charge", async () => {
    rpc.mockResolvedValueOnce({ data: "plan_A", error: null });
    await expect(ensureProviderPlan(provider, CHARGE)).resolves.toBe("plan_A");
    expect(rpc).toHaveBeenCalledWith("provider_plan", KEY);
    expect(createPlan).not.toHaveBeenCalled();
  });

  it("makes a plan the first time, and saves it", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: "plan_B", error: null });
    createPlan.mockResolvedValue({ id: "plan_B" });

    await expect(ensureProviderPlan(provider, CHARGE)).resolves.toBe("plan_B");
    expect(createPlan).toHaveBeenCalledWith({
      cycle: "monthly",
      amountMinor: 117882,
      currency: "INR",
      name: "₹1,178.82 a month",
      description: "Platform subscription, GST included",
      notes: { source: "makerzone" },
    });
    expect(rpc).toHaveBeenLastCalledWith("save_provider_plan", {
      ...KEY,
      p_provider_plan_id: "plan_B",
    });
  });

  it("uses the plan another request saved first", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: "plan_A", error: null });
    createPlan.mockResolvedValue({ id: "plan_C" });
    await expect(ensureProviderPlan(provider, CHARGE)).resolves.toBe("plan_A");
  });

  it("refuses less than ₹1 or part of a paisa, before asking anyone", async () => {
    await expect(
      ensureProviderPlan(provider, { ...CHARGE, amountMinor: 99 }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(
      ensureProviderPlan(provider, { ...CHARGE, amountMinor: 100.5 }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reports a refusal from the provider as a server error, saving nothing", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    createPlan.mockRejectedValue(new Error("Razorpay is down"));
    await expect(ensureProviderPlan(provider, CHARGE)).rejects.toMatchObject({ code: "INTERNAL" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
