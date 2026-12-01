/**
 * Onboarding wizard (§8.A): the 10 steps, progress helpers, suggestions per
 * business type and the schemas of the steps' forms. Client-safe.
 *
 * Steps 1–3 and 5 (account, business type, details, plan + trial) happen
 * before the business exists, on /onboarding; provision_tenant() marks them
 * done. The rest are pages of the setup wizard (/setup/<slug>) and can be
 * finished later from the dashboard checklist.
 */
import { z } from "zod";

import { normaliseHex } from "@/lib/theme/brand";
import { MODULE_KEYS, moduleRegistry, type ModuleKey } from "@/modules/registry";

import type { BusinessType } from "./validations";

export const ONBOARDING_STEPS = [
  { key: "business_registration", title: "Create your account", slug: null, optional: false },
  { key: "business_type", title: "Type of business", slug: null, optional: false },
  { key: "business_information", title: "Business details", slug: null, optional: false },
  { key: "module_selection", title: "Choose modules", slug: "modules", optional: false },
  { key: "plan_trial", title: "Plan and free trial", slug: null, optional: false },
  { key: "branch_setup", title: "Your first branch", slug: "branch", optional: false },
  { key: "team_invitations", title: "Invite your team", slug: "team", optional: true },
  { key: "branding", title: "Logo and colours", slug: "branding", optional: true },
  { key: "domain", title: "Booking page address", slug: "domain", optional: false },
  { key: "initial_settings", title: "Business settings", slug: "settings", optional: false },
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export type OnboardingStepKey = OnboardingStep["key"];
/** Steps that are pages of the setup wizard. */
export type WizardStep = Extract<OnboardingStep, { slug: string }>;
export type WizardStepSlug = WizardStep["slug"];

export const WIZARD_STEPS = ONBOARDING_STEPS.filter(
  (step): step is WizardStep => step.slug !== null,
);
export const WIZARD_STEP_SLUGS = WIZARD_STEPS.map((step) => step.slug) as [
  WizardStepSlug,
  ...WizardStepSlug[],
];

export const STEP_STATUSES = ["done", "skipped"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export interface OnboardingProgress {
  steps: Partial<Record<OnboardingStepKey, { status: StepStatus; at: string }>>;
  completedAt: string | null;
}

const stepEntrySchema = z.object({ status: z.enum(STEP_STATUSES), at: z.string() });

/** The stored `steps` object → known steps only (anything else is ignored). */
export function parseOnboardingSteps(value: unknown): OnboardingProgress["steps"] {
  const steps: OnboardingProgress["steps"] = {};
  if (!value || typeof value !== "object") return steps;
  for (const { key } of ONBOARDING_STEPS) {
    const entry = stepEntrySchema.safeParse((value as Record<string, unknown>)[key]);
    if (entry.success) steps[key] = entry.data;
  }
  return steps;
}

export function wizardStepBySlug(slug: string): WizardStep | undefined {
  return WIZARD_STEPS.find((step) => step.slug === slug);
}

/** The first wizard step without an entry, or null when there is nothing left. */
export function nextWizardStep(progress: OnboardingProgress): WizardStep | null {
  if (progress.completedAt) return null;
  return WIZARD_STEPS.find((step) => !progress.steps[step.key]) ?? null;
}

/** The step after `slug` in wizard order, or null after the last one. */
export function stepAfter(slug: WizardStepSlug): WizardStep | null {
  const index = WIZARD_STEPS.findIndex((step) => step.slug === slug);
  return WIZARD_STEPS[index + 1] ?? null;
}

export interface ChecklistItem {
  key: OnboardingStepKey;
  title: string;
  href: string | null;
  status: StepStatus | "todo";
}

/** All 10 steps with their status, for the wizard's sidebar and the dashboard checklist. */
export function onboardingChecklist(progress: OnboardingProgress): ChecklistItem[] {
  return ONBOARDING_STEPS.map((step) => ({
    key: step.key,
    title: step.title,
    href: step.slug ? `/setup/${step.slug}` : null,
    status: progress.steps[step.key]?.status ?? "todo",
  }));
}

// ── Suggestions per business type (§8.A step 2) ────────────────────────────

interface SetupTemplate {
  modules: readonly ModuleKey[];
  booking: BookingRules;
}

export interface BookingRules {
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  cancellationNoticeHours: number;
}

const BOOKING_DEFAULTS: BookingRules = {
  slotIntervalMinutes: 30,
  minNoticeMinutes: 60,
  maxAdvanceDays: 60,
  cancellationNoticeHours: 24,
};

export const SETUP_TEMPLATES: Record<BusinessType, SetupTemplate> = {
  salon: {
    modules: ["appointments", "crm", "reporting", "salon"],
    booking: { ...BOOKING_DEFAULTS, slotIntervalMinutes: 15 },
  },
  spa: { modules: ["appointments", "crm", "reporting", "salon"], booking: BOOKING_DEFAULTS },
  clinic: {
    modules: ["appointments", "crm", "reporting", "clinic", "clinic_records"],
    booking: { ...BOOKING_DEFAULTS, slotIntervalMinutes: 15, cancellationNoticeHours: 12 },
  },
  consultant: {
    modules: ["appointments", "crm", "reporting"],
    booking: { ...BOOKING_DEFAULTS, minNoticeMinutes: 240 },
  },
  fitness: {
    modules: ["appointments", "crm", "reporting"],
    booking: { ...BOOKING_DEFAULTS, slotIntervalMinutes: 60, maxAdvanceDays: 30 },
  },
  retail: { modules: ["crm", "reporting", "inventory", "ecommerce"], booking: BOOKING_DEFAULTS },
  other: { modules: ["appointments", "crm", "reporting"], booking: BOOKING_DEFAULTS },
};

/** Modules the business can choose from: in the plan and not always on. In registry order. */
export function selectableModules(entitled: Iterable<string>): ModuleKey[] {
  const keys = new Set(entitled);
  return MODULE_KEYS.filter((key) => {
    const kind = moduleRegistry[key].kind;
    return keys.has(key) && (kind === "sellable" || kind === "addon");
  });
}

/** The suggested modules for a business type that the plan includes. */
export function suggestedModules(type: BusinessType, entitled: Iterable<string>): ModuleKey[] {
  const suggested = new Set<string>(SETUP_TEMPLATES[type].modules);
  return selectableModules(entitled).filter((key) => suggested.has(key));
}

/** Chosen modules plus what they need (registry defaults; the database decides). */
export function withRequiredModules(chosen: readonly ModuleKey[]): ModuleKey[] {
  const result = new Set<ModuleKey>();
  const add = (key: ModuleKey) => {
    if (result.has(key)) return;
    result.add(key);
    for (const dep of moduleRegistry[key].requires) add(dep);
  };
  chosen.forEach(add);
  return MODULE_KEYS.filter((key) => result.has(key));
}

// ── Step forms ─────────────────────────────────────────────────────────────

export const moduleSelectionSchema = z.object({
  modules: z.array(z.enum(MODULE_KEYS)).max(MODULE_KEYS.length),
});
export type ModuleSelectionInput = z.infer<typeof moduleSelectionSchema>;

export const completeStepSchema = z.object({
  step: z.enum(WIZARD_STEP_SLUGS),
  status: z.enum(STEP_STATUSES).default("done"),
});

export const SLOT_INTERVALS = [5, 10, 15, 20, 30, 45, 60] as const;
export const TAX_MODES = ["exclusive", "inclusive"] as const;

const wholeNumber = (min: number, max: number, message: string) =>
  z.coerce
    .number({ error: message })
    .int({ error: message })
    .min(min, { error: message })
    .max(max, { error: message });

/** Step 10: tax mode, invoice prefix, booking rules, time zone and currency. */
export const initialSettingsSchema = z.object({
  timezone: z.string().trim().min(1, { error: "Choose a time zone." }),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, { error: "Use a 3-letter currency code." })
    .transform((v) => v.toUpperCase()),
  taxMode: z.enum(TAX_MODES, { error: "Choose how prices include tax." }),
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9/-]{0,7}$/, {
      error: "Use up to 8 letters, digits, / or -, e.g. INV or GLW/25-.",
    }),
  slotIntervalMinutes: z.coerce
    .number()
    .refine((v) => (SLOT_INTERVALS as readonly number[]).includes(v), {
      error: "Choose a slot length.",
    }),
  minNoticeMinutes: wholeNumber(0, 10080, "Use 0–10080 minutes (up to a week)."),
  maxAdvanceDays: wholeNumber(1, 365, "Use 1–365 days."),
  cancellationNoticeHours: wholeNumber(0, 168, "Use 0–168 hours (up to a week)."),
});
export type InitialSettingsInput = z.infer<typeof initialSettingsSchema>;

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

// Blank means "not set".
const optionalColour = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .trim()
    .regex(HEX, { error: "Use a colour like #7c3aed." })
    .transform(normaliseHex)
    .nullable(),
);

export const THEMES = ["system", "light", "dark"] as const;

/** Step 8: app name, colours and theme (logo upload arrives with Task 5.9). */
export const brandingSchema = z.object({
  appName: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(60, { error: "Use up to 60 characters." }).nullable(),
  ),
  primaryColour: optionalColour,
  secondaryColour: optionalColour,
  theme: z.enum(THEMES, { error: "Choose a theme." }),
});
export type BrandingInput = z.infer<typeof brandingSchema>;
