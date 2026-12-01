/**
 * Plans, prices, features and limits (FR-SA-05) and add-on module prices
 * (FR-SA-04) for Super Admins. Through admin_* functions: they re-check
 * platform admin + MFA, version prices, audit every change, and recompute the
 * entitlements of businesses on a plan whose modules, features or limits change.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type { BillingCycle, PlanLimitInput, SavePlanInput } from "../validations";

type Client = SupabaseClient<Database>;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    plans_key_format: { path: "key", message: "Use lowercase letters, digits and underscores." },
    plans_name_length: { path: "name", message: "Enter a name of up to 100 characters." },
    plans_trial_days_range: { path: "trialDays", message: "Use 0–365 days." },
    plans_grace_days_range: { path: "graceDays", message: "Use 0–90 days." },
    plans_read_only_days_range: { path: "readOnlyDays", message: "Use 0–365 days." },
    plan_limits_soft_le_hard: {
      path: "soft",
      message: "The warning level cannot be above the hard limit.",
    },
  },
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: capitalise(e.message) + "." }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: capitalise(e.message) + "." }),
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message }),
    "23502": () =>
      new AppError("VALIDATION_FAILED", {
        message: "A new plan needs a name.",
        details: { issues: [{ path: "name", message: "Enter a name." }] },
      }),
  },
};
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const price = z.object({
  billing_cycle: z.enum(["monthly", "yearly"]),
  currency: z.string(),
  amount: z.coerce.number(),
  valid_from: z.string(),
});
const toPrice = (p: z.infer<typeof price>) => ({
  billingCycle: p.billing_cycle,
  currency: p.currency,
  amount: p.amount,
  validFrom: p.valid_from,
});

const plansSchema = z.array(
  z
    .object({
      key: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      is_public: z.boolean(),
      is_custom: z.boolean(),
      is_active: z.boolean(),
      trial_days: z.number(),
      grace_days: z.number(),
      read_only_days: z.number(),
      sort: z.number(),
      prices: z.array(price),
      modules: z.array(z.string()),
      features: z.array(
        z.object({ key: z.string(), enabled: z.boolean(), value: z.json().nullable() }),
      ),
      limits: z.array(
        z.object({ metric: z.string(), soft: z.number().nullable(), hard: z.number().nullable() }),
      ),
      subscribers: z.number(),
    })
    .transform((p) => ({
      key: p.key,
      name: p.name,
      description: p.description,
      isPublic: p.is_public,
      isCustom: p.is_custom,
      isActive: p.is_active,
      trialDays: p.trial_days,
      graceDays: p.grace_days,
      readOnlyDays: p.read_only_days,
      sort: p.sort,
      prices: p.prices.map(toPrice),
      modules: p.modules,
      features: p.features,
      limits: p.limits,
      subscribers: p.subscribers,
    })),
);
export type AdminPlan = z.infer<typeof plansSchema>[number];

const modulePricesSchema = z.array(
  z
    .object({
      key: z.string(),
      name: z.string(),
      kind: z.string(),
      is_active: z.boolean(),
      prices: z.array(price),
    })
    .transform((m) => ({
      key: m.key,
      name: m.name,
      kind: m.kind,
      isActive: m.is_active,
      prices: m.prices.map(toPrice),
    })),
);
export type ModulePriceList = z.infer<typeof modulePricesSchema>;

const recomputed = z
  .object({ businesses_recomputed: z.number() })
  .transform((r) => ({ businessesRecomputed: r.businesses_recomputed }));

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", { cause: new Error(`${fn} returned an unexpected shape`) });
  }
  return parsed.data;
}

export async function listPlans(client: Client): Promise<AdminPlan[]> {
  const { data, error } = await client.rpc("admin_list_plans");
  if (error) throw dbError(error);
  return parse(plansSchema, data, "admin_list_plans");
}

/** Creates the plan when the key is new (a name is then required), else edits it. */
export async function savePlan(client: Client, key: string, input: SavePlanInput): Promise<void> {
  const names: Record<keyof SavePlanInput, string> = {
    name: "name",
    description: "description",
    isPublic: "is_public",
    isCustom: "is_custom",
    isActive: "is_active",
    trialDays: "trial_days",
    graceDays: "grace_days",
    readOnlyDays: "read_only_days",
    sort: "sort",
  };
  const plan = Object.fromEntries(
    Object.entries(input)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [names[k as keyof SavePlanInput], v]),
  );
  const { error } = await client.rpc("admin_save_plan", { p_key: key, p_plan: plan as Json });
  if (error) throw dbError(error);
}

/** A new price version; null stops offering the cycle. */
export async function setPlanPrice(
  client: Client,
  key: string,
  cycle: BillingCycle,
  amount: number | null,
): Promise<void> {
  const { error } = await client.rpc("admin_set_plan_price", {
    p_key: key,
    p_billing_cycle: cycle,
    p_amount: amount as number,
  });
  if (error) throw dbError(error);
}

export async function setPlanModules(client: Client, key: string, modules: string[]) {
  const { data, error } = await client.rpc("admin_set_plan_modules", {
    p_key: key,
    p_modules: modules,
  });
  if (error) throw dbError(error);
  return parse(recomputed, data, "admin_set_plan_modules");
}

/** enabled null removes the feature from the plan. */
export async function setPlanFeature(
  client: Client,
  key: string,
  feature: string,
  enabled: boolean | null,
  value?: Json,
) {
  const { data, error } = await client.rpc("admin_set_plan_feature", {
    p_key: key,
    p_feature_key: feature,
    p_enabled: enabled as boolean,
    p_value: value,
  });
  if (error) throw dbError(error);
  return parse(recomputed, data, "admin_set_plan_feature");
}

/** Both null removes the limit (unlimited). */
export async function setPlanLimit(
  client: Client,
  key: string,
  metric: string,
  limit: PlanLimitInput,
) {
  const { data, error } = await client.rpc("admin_set_plan_limit", {
    p_key: key,
    p_metric: metric,
    p_soft: limit.soft as number,
    p_hard: limit.hard as number,
  });
  if (error) throw dbError(error);
  return parse(recomputed, data, "admin_set_plan_limit");
}

export async function listModulePrices(client: Client): Promise<ModulePriceList> {
  const { data, error } = await client.rpc("admin_list_module_prices");
  if (error) throw dbError(error);
  return parse(modulePricesSchema, data, "admin_list_module_prices");
}

export async function setModulePrice(
  client: Client,
  moduleKey: string,
  cycle: BillingCycle,
  amount: number | null,
): Promise<void> {
  const { error } = await client.rpc("admin_set_module_price", {
    p_module_key: moduleKey,
    p_billing_cycle: cycle,
    p_amount: amount as number,
  });
  if (error) throw dbError(error);
}
