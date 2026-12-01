import { describe, expect, it } from "vitest";

import {
  ONBOARDING_STEPS,
  WIZARD_STEPS,
  brandingSchema,
  completeStepSchema,
  initialSettingsSchema,
  nextWizardStep,
  onboardingChecklist,
  parseOnboardingSteps,
  selectableModules,
  stepAfter,
  suggestedModules,
  withRequiredModules,
  type OnboardingProgress,
} from "./onboarding";

const at = "2026-12-01T10:00:00Z";
/** What provision_tenant() writes. */
const provisioned: OnboardingProgress = {
  steps: {
    business_registration: { status: "done", at },
    business_type: { status: "done", at },
    business_information: { status: "done", at },
    plan_trial: { status: "done", at },
  },
  completedAt: null,
};

describe("onboarding steps", () => {
  it("has the 10 §8.A steps; six are wizard pages", () => {
    expect(ONBOARDING_STEPS).toHaveLength(10);
    expect(WIZARD_STEPS.map((s) => s.slug)).toEqual([
      "modules",
      "branch",
      "team",
      "branding",
      "domain",
      "settings",
    ]);
  });

  it("keeps only known steps with a valid entry", () => {
    expect(
      parseOnboardingSteps({
        branding: { status: "skipped", at },
        domain: { status: "maybe", at },
        rocket: { status: "done", at },
      }),
    ).toEqual({ branding: { status: "skipped", at } });
    expect(parseOnboardingSteps(null)).toEqual({});
  });

  it("resumes at the first unfinished wizard step", () => {
    expect(nextWizardStep(provisioned)?.slug).toBe("modules");
    const later = {
      ...provisioned,
      steps: {
        ...provisioned.steps,
        module_selection: { status: "done", at },
        team_invitations: { status: "skipped", at },
      },
    } satisfies OnboardingProgress;
    expect(nextWizardStep(later)?.slug).toBe("branch");
    expect(nextWizardStep({ ...later, completedAt: at })).toBeNull();
  });

  it("orders the wizard pages", () => {
    expect(stepAfter("modules")?.slug).toBe("branch");
    expect(stepAfter("settings")).toBeNull();
  });

  it("lists every step with its status and link for the checklist", () => {
    const items = onboardingChecklist(provisioned);
    expect(items).toHaveLength(10);
    expect(items[0]).toMatchObject({ key: "business_registration", status: "done", href: null });
    expect(items[3]).toMatchObject({
      key: "module_selection",
      status: "todo",
      href: "/setup/modules",
    });
  });
});

describe("module suggestions", () => {
  const professional = ["platform", "core", "appointments", "crm", "reporting", "salon", "clinic"];

  it("offers only sellable modules in the plan", () => {
    expect(selectableModules(professional)).toEqual([
      "appointments",
      "crm",
      "reporting",
      "salon",
      "clinic",
    ]);
  });

  it("suggests modules for the business type that the plan includes", () => {
    expect(suggestedModules("salon", professional)).toEqual([
      "appointments",
      "crm",
      "reporting",
      "salon",
    ]);
    expect(suggestedModules("clinic", ["appointments"])).toEqual(["appointments"]);
    expect(suggestedModules("retail", ["appointments"])).toEqual([]);
  });

  it("adds what the chosen modules need", () => {
    expect(withRequiredModules(["salon"])).toEqual(
      expect.arrayContaining(["salon", "appointments", "core", "notifications", "platform"]),
    );
  });
});

describe("step forms", () => {
  it("accepts the initial settings and normalises them", () => {
    const parsed = initialSettingsSchema.parse({
      timezone: "Asia/Kolkata",
      currency: "inr",
      taxMode: "inclusive",
      invoicePrefix: " glw/ ",
      slotIntervalMinutes: "15",
      minNoticeMinutes: "60",
      maxAdvanceDays: 30,
      cancellationNoticeHours: "24",
    });
    expect(parsed).toMatchObject({
      currency: "INR",
      invoicePrefix: "GLW/",
      slotIntervalMinutes: 15,
      minNoticeMinutes: 60,
    });
  });

  it("rejects out-of-range booking rules and long prefixes", () => {
    const result = initialSettingsSchema.safeParse({
      timezone: "Asia/Kolkata",
      currency: "INR",
      taxMode: "none",
      invoicePrefix: "INVOICE-2026",
      slotIntervalMinutes: 7,
      minNoticeMinutes: -1,
      maxAdvanceDays: 0,
      cancellationNoticeHours: 1.5,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      "cancellationNoticeHours",
      "invoicePrefix",
      "maxAdvanceDays",
      "minNoticeMinutes",
      "slotIntervalMinutes",
      "taxMode",
    ]);
  });

  it("normalises colours and clears blanks in branding", () => {
    expect(
      brandingSchema.parse({
        appName: "  ",
        primaryColour: "#ABC",
        secondaryColour: "",
        theme: "dark",
      }),
    ).toEqual({ appName: null, primaryColour: "#aabbcc", secondaryColour: null, theme: "dark" });
    expect(brandingSchema.safeParse({ primaryColour: "red", theme: "dark" }).success).toBe(false);
  });

  it("accepts only wizard steps when completing one", () => {
    expect(completeStepSchema.parse({ step: "team" })).toEqual({ step: "team", status: "done" });
    expect(completeStepSchema.safeParse({ step: "plan_trial" }).success).toBe(false);
  });
});
