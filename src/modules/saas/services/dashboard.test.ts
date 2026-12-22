import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { getAdminDashboard } from "./dashboard";

const raw = {
  generated_at: "2026-12-01T06:00:00Z",
  businesses: { total: 3, active: 2, suspended: 1, closed: 0 },
  subscriptions: {
    trialing: 1,
    active: 2,
    past_due: 0,
    grace: 0,
    read_only: 0,
    suspended: 0,
    trials_ending_7d: 1,
  },
  revenue: { currency: "INR", mrr: 2664.83, arr: 31978, paying: 2 },
  growth: {
    signups_7d: 3,
    signups_30d: 3,
    churned_30d: 0,
    signups_daily: [{ date: "2026-12-01", count: 3 }],
  },
  billing: { failed_payments_30d: 1, open_tickets: null },
  health: {
    notifications_overdue: 0,
    notifications_dead_24h: 0,
    outbox_pending: 1,
    outbox_dead: 0,
  },
  recent_businesses: [
    {
      id: "t-1",
      slug: "glow",
      display_name: "Glow",
      business_type: "salon",
      status: "active",
      created_at: "2026-12-01T05:00:00Z",
      plan_key: "growth",
      subscription_status: "active",
    },
  ],
};

const client = (result: { data: unknown; error: unknown }) =>
  ({ rpc: vi.fn().mockResolvedValue(result) }) as unknown as SupabaseClient<Database>;

describe("getAdminDashboard", () => {
  it("maps admin_dashboard() to camelCase and keeps untracked numbers null", async () => {
    const d = await getAdminDashboard(client({ data: raw, error: null }));
    expect(d.revenue?.mrr).toBe(2664.83);
    expect(d.subscriptions.trialsEnding7d).toBe(1);
    expect(d.billing).toEqual({ failedPayments30d: 1, openTickets: null });
    expect(d.recentBusinesses[0]).toMatchObject({ displayName: "Glow", planKey: "growth" });
  });

  it("leaves revenue out for Support Admins", async () => {
    const d = await getAdminDashboard(client({ data: { ...raw, revenue: null }, error: null }));
    expect(d.revenue).toBeNull();
  });

  it("refuses an unexpected shape", async () => {
    await expect(
      getAdminDashboard(client({ data: { businesses: {} }, error: null })),
    ).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("maps a refusal from the database", async () => {
    await expect(
      getAdminDashboard(client({ data: null, error: { code: "42501", message: "admins only" } })),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
