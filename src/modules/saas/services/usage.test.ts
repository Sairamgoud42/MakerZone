import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { getEntitlements, listUsageAlerts, setLimitOverride } from "./usage";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("getEntitlements", () => {
  it("maps modules and limits with plan, override and enforced values", async () => {
    const c = client({
      data: {
        modules: [
          {
            key: "appointments",
            name: "Appointments",
            kind: "sellable",
            source: "plan",
            valid_until: null,
            features: {},
            enabled: true,
          },
        ],
        limits: [
          {
            metric: "branches",
            name: "Branches",
            type: "gauge",
            unit: "count",
            module: "business_admin",
            used: 1,
            plan: { soft: 1, hard: 1 },
            override: {
              soft: 2,
              hard: 3,
              reason: "Pilot",
              expires_at: "2027-01-01T00:00:00Z",
              active: true,
              created_by_email: "p@example.com",
            },
            effective: { soft: 2, hard: 3 },
          },
        ],
      },
      error: null,
    });
    const e = await getEntitlements(c.client, "t-1");
    expect(e.modules[0]).toMatchObject({ key: "appointments", source: "plan" });
    expect(e.limits[0]).toMatchObject({
      used: 1,
      override: {
        reason: "Pilot",
        expiresAt: "2027-01-01T00:00:00Z",
        createdByEmail: "p@example.com",
      },
      effective: { hard: 3 },
    });
  });
});

describe("setLimitOverride", () => {
  it("sends the override with its expiry", async () => {
    const c = client({ data: null, error: null });
    await setLimitOverride(c.client, "t-1", "branches", {
      soft: 2,
      hard: 3,
      reason: "Pilot",
      expiresAt: "2027-01-01T23:59:59+05:30",
    });
    expect(c.rpc).toHaveBeenCalledWith("admin_set_limit_override", {
      p_tenant_id: "t-1",
      p_metric: "branches",
      p_soft: 2,
      p_hard: 3,
      p_reason: "Pilot",
      p_expires_at: "2027-01-01T23:59:59+05:30",
    });
  });

  it("puts a warning level above the hard limit on the soft field", async () => {
    const c = client({
      data: null,
      error: {
        code: "23514",
        message: 'violates check constraint "tenant_limit_overrides_soft_le_hard"',
      },
    });
    await expect(
      setLimitOverride(c.client, "t-1", "branches", {
        soft: 5,
        hard: 3,
        reason: "x",
        expiresAt: null,
      }),
    ).rejects.toMatchObject({ details: { issues: [expect.objectContaining({ path: "soft" })] } });
  });
});

describe("listUsageAlerts", () => {
  it("maps alerts", async () => {
    const c = client({
      data: [
        {
          tenant_id: "t-1",
          slug: "glow",
          display_name: "Glow",
          metric: "branches",
          metric_name: "Branches",
          unit: "count",
          used: 1,
          soft: 1,
          hard: 1,
          level: "at_limit",
          ratio: 1,
        },
      ],
      error: null,
    });
    await expect(listUsageAlerts(c.client)).resolves.toEqual([
      expect.objectContaining({ tenantId: "t-1", level: "at_limit", metricName: "Branches" }),
    ]);
  });
});
