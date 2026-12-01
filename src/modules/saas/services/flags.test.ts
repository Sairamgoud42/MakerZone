import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { explainFlag, listFlags, saveFlag, setFlagRule } from "./flags";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("listFlags", () => {
  it("maps flags and their rules", async () => {
    const c = client({
      data: [
        {
          key: "appointments.waitlist",
          description: "Waitlist",
          type: "beta",
          default_enabled: false,
          module_key: "appointments",
          updated_at: "2026-12-01T00:00:00Z",
          global: { enabled: true, rollout_percent: 25 },
          plans: [{ plan_key: "growth", plan_name: "Growth", enabled: true }],
          tenants: [{ tenant_id: "t-1", slug: "glow", display_name: "Glow", enabled: false }],
        },
      ],
      error: null,
    });
    const [flag] = await listFlags(c.client);
    expect(flag).toMatchObject({
      key: "appointments.waitlist",
      global: { enabled: true, rolloutPercent: 25 },
      plans: [{ planKey: "growth", enabled: true }],
      tenants: [{ slug: "glow", enabled: false }],
    });
  });
});

describe("saveFlag / setFlagRule", () => {
  it("sends only the fields given, in database names", async () => {
    const c = client({ data: null, error: null });
    await saveFlag(c.client, "ops.banner", { description: "Banner", defaultEnabled: true });
    expect(c.rpc).toHaveBeenCalledWith("admin_save_flag", {
      p_key: "ops.banner",
      p_flag: { description: "Banner", default_enabled: true },
    });
  });

  it("asks for a description when a new flag has none", async () => {
    const c = client({ data: null, error: { code: "23502", message: "null value" } });
    await expect(saveFlag(c.client, "ops.banner", { type: "ops" })).rejects.toMatchObject({
      details: { issues: [{ path: "description", message: "Describe what the flag controls." }] },
    });
  });

  it("removes a rule with enabled null", async () => {
    const c = client({ data: null, error: null });
    await setFlagRule(c.client, "ops.banner", { scope: "tenant", target: "glow", enabled: null });
    expect(c.rpc).toHaveBeenCalledWith("admin_set_flag_rule", {
      p_key: "ops.banner",
      p_scope: "tenant",
      p_target: "glow",
      p_enabled: null,
      p_rollout_percent: undefined,
      p_reason: undefined,
    });
  });

  it("reports an unknown business", async () => {
    const c = client({
      data: null,
      error: { code: "P0002", message: "no business with the address nobody" },
    });
    await expect(
      setFlagRule(c.client, "ops.banner", { scope: "tenant", target: "nobody", enabled: true }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", message: "No business with the address nobody." });
  });
});

describe("explainFlag", () => {
  it("says which rule decided", async () => {
    const c = client({
      data: { enabled: true, decided_by: "plan", bucket: 42, business: "Glow", plan_key: "growth" },
      error: null,
    });
    await expect(explainFlag(c.client, "ops.banner", "glow")).resolves.toEqual({
      enabled: true,
      decidedBy: "plan",
      bucket: 42,
      business: "Glow",
      planKey: "growth",
      rolloutPercent: null,
    });
  });
});
