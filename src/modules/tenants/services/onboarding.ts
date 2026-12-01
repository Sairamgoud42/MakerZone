/**
 * Onboarding wizard (§8.A): progress, module selection, initial settings and
 * branding. Reads go through RLS (members of the business); writes through
 * complete_onboarding_step / set_enabled_modules / update_tenant_settings /
 * update_tenant_branding, which check permission and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import { moduleRegistry, type ModuleKey } from "@/modules/registry";
import type { Database } from "@/types/database";

import {
  parseOnboardingSteps,
  wizardStepBySlug,
  type BookingRules,
  type BrandingInput,
  type InitialSettingsInput,
  type OnboardingProgress,
  type StepStatus,
  type WizardStepSlug,
} from "../onboarding";
import type { BusinessType } from "../validations";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });

const ONBOARDING_ERRORS: DatabaseErrorOptions = {
  fields: {
    tenant_settings_timezone_valid: issue("timezone", "Choose a valid time zone."),
    tenant_settings_currency_format: issue("currency", "Use a 3-letter currency code."),
    tenant_settings_tax_mode_check: issue("taxMode", "Choose inclusive or exclusive."),
    tenant_settings_invoice_prefix_format: issue(
      "invoicePrefix",
      "Use up to 8 letters, digits, / or -.",
    ),
    tenant_settings_booking_rules_range: issue(
      "slotIntervalMinutes",
      "Check the booking rules: one of them is out of range.",
    ),
    tenant_branding_app_name_length: issue("appName", "Use 1–60 characters."),
    tenant_branding_primary_colour_format: issue("primaryColour", "Use a colour like #7c3aed."),
    tenant_branding_secondary_colour_format: issue("secondaryColour", "Use a colour like #7c3aed."),
    tenant_branding_theme_check: issue("theme", "Choose a theme."),
  },
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message, cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ014: (e) => {
      const key = /"module"\s*:\s*"([a-z_]+)"/.exec(e.details ?? "")?.[1];
      const name = key && key in moduleRegistry ? moduleRegistry[key as ModuleKey].name : key;
      return new AppError("VALIDATION_FAILED", {
        message: `${name ?? "A module"} is not in your plan.`,
        details: { issues: [issue("modules", `${name ?? "A module"} is not in your plan.`)] },
        cause: e,
      });
    },
  },
};

const onboardingError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ONBOARDING_ERRORS);

// ── Progress ───────────────────────────────────────────────────────────────

export async function getOnboardingProgress(
  client: Client,
  tenantId: string,
): Promise<OnboardingProgress> {
  const { data, error } = await client
    .from("onboarding_progress")
    .select("steps, completed_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw onboardingError(error);
  // Businesses created before the wizard have no row: nothing to resume.
  if (!data) return { steps: {}, completedAt: null };
  return { steps: parseOnboardingSteps(data.steps), completedAt: data.completed_at };
}

export async function completeOnboardingStep(
  client: Client,
  tenantId: string,
  slug: WizardStepSlug,
  status: StepStatus = "done",
): Promise<OnboardingProgress> {
  const step = wizardStepBySlug(slug);
  if (!step) throw new AppError("NOT_FOUND", { message: "Unknown setup step." });
  const { data, error } = await client.rpc("complete_onboarding_step", {
    p_tenant_id: tenantId,
    p_step: step.key,
    p_status: status,
  });
  if (error) throw onboardingError(error);
  const result = data as { steps?: unknown; completed_at?: string | null } | null;
  return { steps: parseOnboardingSteps(result?.steps), completedAt: result?.completed_at ?? null };
}

// ── What the wizard shows ──────────────────────────────────────────────────

export interface TenantSetup {
  tenantId: string;
  slug: string;
  displayName: string;
  businessType: BusinessType;
  settings: {
    timezone: string;
    currency: string;
    taxMode: "exclusive" | "inclusive";
    invoicePrefix: string | null;
    booking: Partial<BookingRules>;
  };
  branding: {
    appName: string | null;
    primaryColour: string | null;
    secondaryColour: string | null;
    theme: "system" | "light" | "dark";
  };
  enabledModules: string[];
}

const bookingSchema = z
  .object({
    slot_interval_minutes: z.number().optional(),
    min_notice_minutes: z.number().optional(),
    max_advance_days: z.number().optional(),
    cancellation_notice_hours: z.number().optional(),
  })
  .catch({});

export async function getTenantSetup(client: Client, tenantId: string): Promise<TenantSetup> {
  const [tenant, settings, branding, modules] = await Promise.all([
    client
      .from("tenants")
      .select("id, slug, display_name, business_type")
      .eq("id", tenantId)
      .maybeSingle(),
    client
      .from("tenant_settings")
      .select("timezone, currency, tax_mode, invoice_settings, booking_settings")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    client
      .from("tenant_branding")
      .select("app_name, primary_colour, secondary_colour, theme")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    client
      .from("tenant_modules")
      .select("module_key")
      .eq("tenant_id", tenantId)
      .eq("is_enabled", true),
  ]);
  for (const result of [tenant, settings, branding, modules]) {
    if (result.error) throw onboardingError(result.error);
  }
  if (!tenant.data || !settings.data || !branding.data) {
    throw new AppError("NOT_FOUND", { message: "Business not found." });
  }

  const theme = branding.data.theme;
  const invoice = settings.data.invoice_settings as Record<string, unknown> | null;
  const booking = bookingSchema.parse(settings.data.booking_settings);
  return {
    tenantId: tenant.data.id,
    slug: tenant.data.slug,
    displayName: tenant.data.display_name,
    businessType: tenant.data.business_type as BusinessType,
    settings: {
      timezone: settings.data.timezone,
      currency: settings.data.currency,
      taxMode: settings.data.tax_mode === "inclusive" ? "inclusive" : "exclusive",
      invoicePrefix: typeof invoice?.prefix === "string" ? invoice.prefix : null,
      booking: {
        slotIntervalMinutes: booking.slot_interval_minutes,
        minNoticeMinutes: booking.min_notice_minutes,
        maxAdvanceDays: booking.max_advance_days,
        cancellationNoticeHours: booking.cancellation_notice_hours,
      },
    },
    branding: {
      appName: branding.data.app_name,
      primaryColour: branding.data.primary_colour,
      secondaryColour: branding.data.secondary_colour,
      theme: theme === "light" || theme === "dark" ? theme : "system",
    },
    enabledModules: (modules.data ?? []).map((row) => row.module_key),
  };
}

// ── Writes ─────────────────────────────────────────────────────────────────

/** Turns on exactly these modules (plus core and required ones); returns the enabled set. */
export async function setEnabledModules(
  client: Client,
  tenantId: string,
  modules: readonly ModuleKey[],
): Promise<string[]> {
  const { data, error } = await client.rpc("set_enabled_modules", {
    p_tenant_id: tenantId,
    p_module_keys: [...modules],
  });
  if (error) throw onboardingError(error);
  return data ?? [];
}

export async function updateInitialSettings(
  client: Client,
  tenantId: string,
  input: InitialSettingsInput,
): Promise<void> {
  const { error } = await client.rpc("update_tenant_settings", {
    p_tenant_id: tenantId,
    p_changes: {
      timezone: input.timezone,
      currency: input.currency,
      tax_mode: input.taxMode,
      invoice_settings: { prefix: input.invoicePrefix },
      booking_settings: {
        slot_interval_minutes: input.slotIntervalMinutes,
        min_notice_minutes: input.minNoticeMinutes,
        max_advance_days: input.maxAdvanceDays,
        cancellation_notice_hours: input.cancellationNoticeHours,
      },
    },
  });
  if (error) throw onboardingError(error);
}

export async function updateBranding(
  client: Client,
  tenantId: string,
  input: BrandingInput,
): Promise<void> {
  const { error } = await client.rpc("update_tenant_branding", {
    p_tenant_id: tenantId,
    p_changes: {
      app_name: input.appName,
      primary_colour: input.primaryColour,
      secondary_colour: input.secondaryColour,
      theme: input.theme,
    },
  });
  if (error) throw onboardingError(error);
}

// ── Roles a new member can be invited with (step 7) ────────────────────────

export interface InvitableRole {
  id: string;
  key: string;
  name: string;
}

/** Every role of the business except Owner (ownership is transferred, never invited). */
export async function listInvitableRoles(
  client: Client,
  tenantId: string,
): Promise<InvitableRole[]> {
  const { data, error } = await client
    .from("roles")
    .select("id, key, name")
    .eq("tenant_id", tenantId)
    .neq("key", "owner")
    .order("name");
  if (error) throw onboardingError(error);
  return data ?? [];
}

// ── Plans for a new business (step 5) ──────────────────────────────────────

export interface TrialPlan {
  key: string;
  name: string;
  description: string | null;
  trialDays: number;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  modules: string[];
}

const trialPlansSchema = z.array(
  z.object({
    key: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    trial_days: z.number(),
    monthly_price: z.number().nullable(),
    yearly_price: z.number().nullable(),
    modules: z.array(z.string()),
  }),
);

export async function listTrialPlans(client: Client): Promise<TrialPlan[]> {
  const { data, error } = await client.rpc("list_trial_plans");
  if (error) throw onboardingError(error);
  const parsed = trialPlansSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("list_trial_plans returned an unexpected shape"),
    });
  }
  return parsed.data.map((p) => ({
    key: p.key,
    name: p.name,
    description: p.description,
    trialDays: p.trial_days,
    monthlyPrice: p.monthly_price,
    yearlyPrice: p.yearly_price,
    modules: p.modules,
  }));
}
