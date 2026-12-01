import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  completeOnboardingStep,
  getOnboardingProgress,
  listTrialPlans,
  setEnabledModules,
  updateBranding,
  updateInitialSettings,
} from "./onboarding";

function client(rpcResult: { data: unknown; error: unknown }, row: unknown = null) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  const rpc = vi.fn().mockResolvedValue(rpcResult);
  return {
    rpc,
    client: { rpc, from: vi.fn().mockReturnValue(query) } as unknown as SupabaseClient<Database>,
  };
}

async function caught(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("getOnboardingProgress", () => {
  it("parses the stored steps", async () => {
    const c = client(
      { data: null, error: null },
      { steps: { domain: { status: "done", at: "x" }, junk: 1 }, completed_at: null },
    );
    expect(await getOnboardingProgress(c.client, "t-1")).toEqual({
      steps: { domain: { status: "done", at: "x" } },
      completedAt: null,
    });
  });

  it("treats a missing row as nothing done", async () => {
    const c = client({ data: null, error: null }, null);
    expect(await getOnboardingProgress(c.client, "t-1")).toEqual({ steps: {}, completedAt: null });
  });
});

describe("completeOnboardingStep", () => {
  it("sends the step key for the wizard page", async () => {
    const c = client({
      data: { steps: { team_invitations: { status: "skipped", at: "x" } }, completed_at: null },
      error: null,
    });
    const progress = await completeOnboardingStep(c.client, "t-1", "team", "skipped");
    expect(c.rpc).toHaveBeenCalledWith("complete_onboarding_step", {
      p_tenant_id: "t-1",
      p_step: "team_invitations",
      p_status: "skipped",
    });
    expect(progress.steps.team_invitations?.status).toBe("skipped");
  });
});

describe("setEnabledModules", () => {
  it("returns the enabled set", async () => {
    const c = client({ data: ["appointments", "core", "salon"], error: null });
    expect(await setEnabledModules(c.client, "t-1", ["salon"])).toEqual([
      "appointments",
      "core",
      "salon",
    ]);
    expect(c.rpc).toHaveBeenCalledWith("set_enabled_modules", {
      p_tenant_id: "t-1",
      p_module_keys: ["salon"],
    });
  });

  it("names the module that is not in the plan", async () => {
    const c = client({
      data: null,
      error: {
        code: "MZ014",
        message: "module crm is not in your plan",
        details: '{"module" : "crm"}',
      },
    });
    const error = await caught(setEnabledModules(c.client, "t-1", ["crm"]));
    expect(isAppError(error) && error.code).toBe("VALIDATION_FAILED");
    expect(isAppError(error) && error.message).toBe(
      "Customer Management / CRM is not in your plan.",
    );
  });
});

describe("updateInitialSettings", () => {
  const input = {
    timezone: "Asia/Kolkata",
    currency: "INR",
    taxMode: "exclusive" as const,
    invoicePrefix: "INV",
    slotIntervalMinutes: 15,
    minNoticeMinutes: 60,
    maxAdvanceDays: 60,
    cancellationNoticeHours: 24,
  };

  it("sends the settings in the database's shape", async () => {
    const c = client({ data: null, error: null });
    await updateInitialSettings(c.client, "t-1", input);
    expect(c.rpc).toHaveBeenCalledWith("update_tenant_settings", {
      p_tenant_id: "t-1",
      p_changes: {
        timezone: "Asia/Kolkata",
        currency: "INR",
        tax_mode: "exclusive",
        invoice_settings: { prefix: "INV" },
        booking_settings: {
          slot_interval_minutes: 15,
          min_notice_minutes: 60,
          max_advance_days: 60,
          cancellation_notice_hours: 24,
        },
      },
    });
  });

  it("maps a failed check to its field", async () => {
    const c = client({
      data: null,
      error: {
        code: "23514",
        message:
          'new row for relation "tenant_settings" violates check constraint "tenant_settings_invoice_prefix_format"',
      },
    });
    const error = await caught(updateInitialSettings(c.client, "t-1", input));
    expect(isAppError(error) && error.details).toMatchObject({
      issues: [{ path: "invoicePrefix" }],
    });
  });

  it("reports a business that is not active", async () => {
    const c = client({ data: null, error: { code: "MZ005", message: "not active" } });
    const error = await caught(updateInitialSettings(c.client, "t-1", input));
    expect(isAppError(error) && error.code).toBe("FORBIDDEN");
  });
});

describe("updateBranding", () => {
  it("sends the branding fields", async () => {
    const c = client({ data: null, error: null });
    await updateBranding(c.client, "t-1", {
      appName: null,
      primaryColour: "#7c3aed",
      secondaryColour: null,
      theme: "system",
    });
    expect(c.rpc).toHaveBeenCalledWith("update_tenant_branding", {
      p_tenant_id: "t-1",
      p_changes: {
        app_name: null,
        primary_colour: "#7c3aed",
        secondary_colour: null,
        theme: "system",
      },
    });
  });
});

describe("listTrialPlans", () => {
  it("returns the plans in camelCase", async () => {
    const c = client({
      data: [
        {
          key: "starter",
          name: "Starter",
          description: null,
          trial_days: 14,
          monthly_price: 499,
          yearly_price: 4990,
          modules: ["appointments"],
        },
      ],
      error: null,
    });
    expect(await listTrialPlans(c.client)).toEqual([
      {
        key: "starter",
        name: "Starter",
        description: null,
        trialDays: 14,
        monthlyPrice: 499,
        yearlyPrice: 4990,
        modules: ["appointments"],
      },
    ]);
  });

  it("refuses an unexpected shape", async () => {
    const c = client({ data: [{ key: 1 }], error: null });
    const error = await caught(listTrialPlans(c.client));
    expect(isAppError(error) && error.code).toBe("INTERNAL");
  });
});
