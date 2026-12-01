import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { listPlans, savePlan, setPlanLimit, setPlanPrice } from "./plans";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("listPlans", () => {
  it("maps plans with numeric prices", async () => {
    const c = client({
      data: [
        {
          key: "growth",
          name: "Growth",
          description: null,
          is_public: true,
          is_custom: false,
          is_active: true,
          trial_days: 14,
          grace_days: 7,
          read_only_days: 30,
          sort: 20,
          prices: [
            {
              billing_cycle: "monthly",
              currency: "INR",
              amount: "999.00",
              valid_from: "2026-11-30",
            },
          ],
          modules: ["appointments", "crm"],
          features: [{ key: "appointments.recurring", enabled: true, value: { max: 12 } }],
          limits: [{ metric: "branches", soft: 1, hard: 2 }],
          subscribers: 4,
        },
      ],
      error: null,
    });
    const [plan] = await listPlans(c.client);
    expect(plan).toMatchObject({
      key: "growth",
      isPublic: true,
      prices: [{ billingCycle: "monthly", amount: 999 }],
      limits: [{ metric: "branches", hard: 2 }],
      subscribers: 4,
    });
  });
});

describe("savePlan", () => {
  it("sends only the fields given, in database names", async () => {
    const c = client({ data: null, error: null });
    await savePlan(c.client, "pilot", { name: "Pilot", trialDays: 30, isPublic: false });
    expect(c.rpc).toHaveBeenCalledWith("admin_save_plan", {
      p_key: "pilot",
      p_plan: { name: "Pilot", trial_days: 30, is_public: false },
    });
  });

  it("asks for a name when a new plan has none", async () => {
    const c = client({
      data: null,
      error: { code: "23502", message: "null value in column name" },
    });
    await expect(savePlan(c.client, "pilot", { trialDays: 3 })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "name", message: "Enter a name." }] },
    });
  });

  it("puts a bad key on the key field", async () => {
    const c = client({
      data: null,
      error: { code: "23514", message: 'violates check constraint "plans_key_format"' },
    });
    await expect(savePlan(c.client, "Bad", { name: "x" })).rejects.toMatchObject({
      details: { issues: [expect.objectContaining({ path: "key" })] },
    });
  });
});

describe("setPlanPrice / setPlanLimit", () => {
  it("passes null to stop offering a cycle", async () => {
    const c = client({ data: null, error: null });
    await setPlanPrice(c.client, "growth", "yearly", null);
    expect(c.rpc).toHaveBeenCalledWith("admin_set_plan_price", {
      p_key: "growth",
      p_billing_cycle: "yearly",
      p_amount: null,
    });
  });

  it("returns how many businesses were recomputed", async () => {
    const c = client({ data: { businesses_recomputed: 2 }, error: null });
    await expect(
      setPlanLimit(c.client, "growth", "branches", { soft: 2, hard: 3 }),
    ).resolves.toEqual({
      businessesRecomputed: 2,
    });
  });
});
