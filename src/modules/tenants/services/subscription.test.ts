import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { getSubscriptionOverview } from "./subscription";

function client(data: unknown) {
  const rpc = vi.fn().mockResolvedValue({ data, error: null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

const row = {
  plan: { key: "growth", name: "Growth", description: null, is_custom: false, is_public: true },
  subscription: {
    status: "trialing",
    billing_cycle: "monthly",
    trial_ends_at: "2026-12-15T00:00:00Z",
    current_period_start: "2026-12-01T00:00:00Z",
    current_period_end: "2026-12-15T00:00:00Z",
    grace_ends_at: null,
    read_only_ends_at: null,
    cancel_at_period_end: false,
    provider: "manual",
  },
  // numeric(18,2) arrives as a number or a string depending on the driver.
  price: { amount: "999.00", currency: "INR" },
  plan_modules: ["appointments", "crm"],
  addons: [
    { type: "module", ref_key: "inventory", quantity: 1, unit_amount: 499, currency: "INR" },
  ],
  limits: [
    {
      metric: "users",
      name: "Users",
      type: "gauge",
      unit: "count",
      used: 2,
      soft: 8,
      hard: 10,
      overridden: false,
    },
  ],
  // Still returned by the function; the page reads the subscription history (Task 9.8).
  events: [
    { type: "trial_extended", from: "trialing", to: "trialing", at: "2026-12-02T00:00:00Z" },
  ],
};

describe("getSubscriptionOverview", () => {
  it("returns the overview in camelCase with numeric amounts", async () => {
    const c = client(row);
    const overview = await getSubscriptionOverview(c.client, "t-1");
    expect(c.rpc).toHaveBeenCalledWith("subscription_overview", { p_tenant_id: "t-1" });
    expect(overview).toMatchObject({
      plan: { key: "growth", isCustom: false },
      status: "trialing",
      billingCycle: "monthly",
      price: { amount: 999, currency: "INR" },
      addons: [{ type: "module", key: "inventory", unitAmount: 499 }],
      limits: [{ metric: "users", used: 2, hard: 10 }],
    });
  });

  it("returns null without a live subscription", async () => {
    expect(await getSubscriptionOverview(client(null).client, "t-1")).toBeNull();
  });

  it("refuses an unexpected shape", async () => {
    await expect(getSubscriptionOverview(client({ plan: 1 }).client, "t-1")).rejects.toSatisfy(
      (error: unknown) => isAppError(error) && error.code === "INTERNAL",
    );
  });
});
