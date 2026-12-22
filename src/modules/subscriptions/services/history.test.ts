import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { getSubscriptionHistory } from "./history";

function client(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

const blank = {
  from_status: null,
  to_status: null,
  plan: null,
  previous_plan: null,
  billing_cycle: null,
  amount: null,
  currency: null,
  method: null,
  renewal: null,
  until: null,
  module: null,
  status: null,
  document: null,
};

const row = {
  timezone: "Asia/Kolkata",
  next_before: "2026-12-20T09:00:00.123456+00:00",
  moments: [
    {
      at: "2026-12-21T09:00:00.654321+00:00",
      actor: { kind: "automatic" },
      entries: [
        {
          ...blank,
          type: "payment_received",
          // numeric arrives as a number or a string depending on the driver.
          amount: "1178.82",
          currency: "INR",
          method: "upi",
          renewal: true,
          until: "2027-01-21T09:00:00+00:00",
          document: { id: "inv-1", number: "MZ/26-27/00012" },
        },
        {
          ...blank,
          type: "status_changed",
          from_status: "past_due",
          to_status: "active",
          plan: "Growth",
          billing_cycle: "monthly",
        },
      ],
    },
    {
      at: "2026-12-20T09:00:00.123456+00:00",
      actor: { kind: "member", name: "Asha Rao", is_you: false },
      entries: [{ ...blank, type: "cancel_scheduled", billing_cycle: "weekly" }],
    },
  ],
};

describe("getSubscriptionHistory", () => {
  it("returns the moments in camelCase with numeric amounts", async () => {
    const c = client({ data: row, error: null });
    const history = await getSubscriptionHistory(c.client, "t-1");

    expect(c.rpc).toHaveBeenCalledWith("subscription_history", { p_tenant_id: "t-1" });
    expect(history.timezone).toBe("Asia/Kolkata");
    expect(history.nextBefore).toBe("2026-12-20T09:00:00.123456+00:00");
    expect(history.moments[0]).toEqual({
      at: "2026-12-21T09:00:00.654321+00:00",
      actor: { kind: "automatic" },
      entries: [
        {
          type: "payment_received",
          fromStatus: null,
          toStatus: null,
          plan: null,
          previousPlan: null,
          billingCycle: null,
          amount: 1178.82,
          currency: "INR",
          method: "upi",
          renewal: true,
          until: "2027-01-21T09:00:00+00:00",
          module: null,
          status: null,
          document: { id: "inv-1", number: "MZ/26-27/00012" },
        },
        expect.objectContaining({
          type: "status_changed",
          fromStatus: "past_due",
          toStatus: "active",
          plan: "Growth",
          billingCycle: "monthly",
          renewal: false,
        }),
      ],
    });
    expect(history.moments[1]?.actor).toEqual({ kind: "member", name: "Asha Rao", isYou: false });
  });

  it("leaves out a billing cycle it doesn't know", async () => {
    const history = await getSubscriptionHistory(client({ data: row, error: null }).client, "t-1");
    expect(history.moments[1]?.entries[0]?.billingCycle).toBeNull();
  });

  it("asks for the page before a moment", async () => {
    const c = client({ data: { ...row, next_before: null, moments: [] }, error: null });
    const history = await getSubscriptionHistory(c.client, "t-1", {
      before: "2026-12-20T09:00:00.123456+00:00",
      limit: 5,
    });
    expect(c.rpc).toHaveBeenCalledWith("subscription_history", {
      p_tenant_id: "t-1",
      p_before: "2026-12-20T09:00:00.123456+00:00",
      p_limit: 5,
    });
    expect(history).toEqual({ timezone: "Asia/Kolkata", nextBefore: null, moments: [] });
  });

  it("throws a database error", async () => {
    const c = client({ data: null, error: { code: "42501", message: "not allowed" } });
    await expect(getSubscriptionHistory(c.client, "t-1")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("refuses an unexpected shape", async () => {
    const c = client({ data: { moments: 1 }, error: null });
    await expect(getSubscriptionHistory(c.client, "t-1")).rejects.toSatisfy(
      (error: unknown) => isAppError(error) && error.code === "INTERNAL",
    );
  });
});
