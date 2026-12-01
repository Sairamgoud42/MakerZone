/**
 * Task 5.2: the onboarding wizard end to end, through real PostgREST and RLS.
 *
 *   Owen creates "Bloom" on Growth (appointments, CRM, reports), works through
 *   every wizard step and finishes; Olga, who is not a member, cannot touch it.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { isAppError } from "@/lib/errors";
import { WIZARD_STEPS, nextWizardStep } from "@/modules/tenants";
import {
  completeOnboardingStep,
  getOnboardingProgress,
  getTenantSetup,
  listTrialPlans,
  provisionTenant,
  setEnabledModules,
  updateBranding,
  updateInitialSettings,
} from "@/modules/tenants/server";

import { INTEGRATION, anonClient, createUser, slug, userClient, type TestUser } from "./support";

async function caught(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe.skipIf(!INTEGRATION)("onboarding wizard", () => {
  let owen: TestUser;
  let olga: TestUser;
  let tenantId: string;

  beforeAll(async () => {
    [owen, olga] = await Promise.all([createUser("owen"), createUser("olga")]);
    ({ tenantId } = await provisionTenant(userClient(owen.token), {
      slug: slug("bloom"),
      legalName: "Bloom Wellness LLP",
      displayName: "Bloom",
      businessType: "spa",
      planKey: "growth",
    }));
  });

  it("anyone can see the trial plans", async () => {
    const plans = await listTrialPlans(anonClient());
    // Other suites may add plans; the seeded self-service ones are always there.
    expect(plans.map((p) => p.key)).toEqual(
      expect.arrayContaining(["starter", "growth", "professional"]),
    );
    expect(plans.map((p) => p.key)).not.toContain("enterprise");
    expect(plans.find((p) => p.key === "growth")?.modules).toEqual(
      expect.arrayContaining(["appointments", "crm", "reporting"]),
    );
  });

  it("starts at module selection after provisioning", async () => {
    const progress = await getOnboardingProgress(userClient(owen.token), tenantId);
    expect(Object.keys(progress.steps).sort()).toEqual([
      "business_information",
      "business_registration",
      "business_type",
      "plan_trial",
    ]);
    expect(nextWizardStep(progress)?.slug).toBe("modules");
  });

  it("turns on only the chosen modules, within the plan", async () => {
    const client = userClient(owen.token);
    const enabled = await setEnabledModules(client, tenantId, ["crm"]);
    expect(enabled).toContain("crm");
    expect(enabled).toContain("core");
    expect(enabled).not.toContain("appointments");
    expect((await getTenantSetup(client, tenantId)).enabledModules).not.toContain("reporting");

    const error = await caught(setEnabledModules(client, tenantId, ["salon"]));
    expect(isAppError(error) && error.code).toBe("VALIDATION_FAILED");
  });

  it("saves the initial settings and branding", async () => {
    const client = userClient(owen.token);
    await updateInitialSettings(client, tenantId, {
      timezone: "Asia/Kolkata",
      currency: "INR",
      taxMode: "inclusive",
      invoicePrefix: "BLM",
      slotIntervalMinutes: 30,
      minNoticeMinutes: 120,
      maxAdvanceDays: 45,
      cancellationNoticeHours: 12,
    });
    await updateBranding(client, tenantId, {
      appName: "Bloom Spa",
      primaryColour: "#0f766e",
      secondaryColour: null,
      theme: "light",
    });

    const setup = await getTenantSetup(client, tenantId);
    expect(setup.settings).toMatchObject({
      taxMode: "inclusive",
      invoicePrefix: "BLM",
      booking: { slotIntervalMinutes: 30, minNoticeMinutes: 120 },
    });
    expect(setup.branding).toEqual({
      appName: "Bloom Spa",
      primaryColour: "#0f766e",
      secondaryColour: null,
      theme: "light",
    });
  });

  it("does not allow direct writes to settings", async () => {
    const { error } = await userClient(owen.token)
      .from("tenant_settings")
      .update({ tax_mode: "exclusive" })
      .eq("tenant_id", tenantId);
    expect(error?.code).toBe("42501");
  });

  it("keeps strangers out", async () => {
    const client = userClient(olga.token);
    // Started one at a time, so no rejection is left unhandled while another is awaited.
    for (const attempt of [
      () => setEnabledModules(client, tenantId, ["crm"]),
      () =>
        updateBranding(client, tenantId, {
          appName: "Hacked",
          primaryColour: null,
          secondaryColour: null,
          theme: "dark",
        }),
      () => completeOnboardingStep(client, tenantId, "domain"),
    ]) {
      const error = await caught(attempt());
      expect(isAppError(error) && error.code).toBe("FORBIDDEN");
    }
  });

  it("finishes when every wizard step is done or skipped", async () => {
    const client = userClient(owen.token);
    let progress = await getOnboardingProgress(client, tenantId);
    for (const step of WIZARD_STEPS) {
      expect(progress.completedAt).toBeNull();
      progress = await completeOnboardingStep(
        client,
        tenantId,
        step.slug,
        step.optional ? "skipped" : "done",
      );
    }
    expect(progress.completedAt).not.toBeNull();
    expect(progress.steps.team_invitations?.status).toBe("skipped");
    expect(nextWizardStep(progress)).toBeNull();
  });
});
