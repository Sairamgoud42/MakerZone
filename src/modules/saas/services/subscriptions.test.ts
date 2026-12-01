import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { assignPlan, extendTrial, getSubscription, setAddon } from "./subscriptions";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("getSubscription", () => {
  it("maps the subscription and pulls each change's reason out", async () => {
    const c = client({
      data: {
        subscription: {
          id: "s-1",
          plan_key: "growth",
          status: "active",
          billing_cycle: "monthly",
          provider: "manual",
          trial_ends_at: null,
          current_period_start: "2026-12-01T00:00:00Z",
          current_period_end: "2027-01-01T00:00:00Z",
          cancel_at_period_end: false,
        },
        items: [
          { type: "plan", key: "growth", quantity: 1, unit_amount: "999.00", currency: "INR" },
        ],
        events: [
          {
            type: "plan_assigned",
            from_status: "trialing",
            to_status: "active",
            payload: { reason: "Paid by transfer" },
            actor_email: "p@example.com",
            at: "2026-12-01T00:00:00Z",
          },
        ],
        plans: [{ key: "growth", name: "Growth", is_public: true }],
        addons: [{ key: "inventory", name: "Inventory" }],
      },
      error: null,
    });
    const s = await getSubscription(c.client, "t-1");
    expect(s.subscription).toMatchObject({ planKey: "growth", billingCycle: "monthly" });
    expect(s.items[0].unitAmount).toBe(999);
    expect(s.events[0]).toMatchObject({ reason: "Paid by transfer", actorEmail: "p@example.com" });
  });
});

describe("changes", () => {
  it("assigns a plan with the reason", async () => {
    const c = client({ data: "s-1", error: null });
    await expect(
      assignPlan(c.client, "t-1", { planKey: "growth", billingCycle: "yearly", reason: "Offline" }),
    ).resolves.toEqual({ subscriptionId: "s-1" });
    expect(c.rpc).toHaveBeenCalledWith("admin_assign_plan", {
      p_tenant_id: "t-1",
      p_plan_key: "growth",
      p_billing_cycle: "yearly",
      p_reason: "Offline",
    });
  });

  it.each([
    ["MZ008", "CONFLICT", "only a trial can be extended", "Only a trial can be extended."],
    ["MZ011", "VALIDATION_FAILED", "extend by 1–90 days", "Extend by 1–90 days."],
    ["P0002", "NOT_FOUND", "business not found", "Business not found."],
  ])("maps %s to %s with a readable message", async (sqlstate, code, raw, message) => {
    const c = client({ data: null, error: { code: sqlstate, message: raw } });
    await expect(extendTrial(c.client, "t-1", 7, "Why")).rejects.toMatchObject({ code, message });
  });

  it("adds and removes add-ons", async () => {
    const c = client({ data: null, error: null });
    await setAddon(c.client, "t-1", "inventory", false, "Not needed");
    expect(c.rpc).toHaveBeenCalledWith("admin_set_addon", {
      p_tenant_id: "t-1",
      p_module_key: "inventory",
      p_enabled: false,
      p_reason: "Not needed",
    });
  });
});
