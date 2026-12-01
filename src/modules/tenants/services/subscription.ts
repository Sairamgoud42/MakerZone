/**
 * The business's own subscription (FR-BA-10, view only at MVP): plan, status
 * and dates, price, included modules, add-ons, usage against limits and recent
 * changes, from subscription_overview() (business_admin.subscription.view).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from "../access";

type Client = SupabaseClient<Database>;

const amount = z.union([z.number(), z.string()]).transform(Number);

const overviewSchema = z.object({
  plan: z.object({
    key: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    is_custom: z.boolean(),
    is_public: z.boolean(),
  }),
  subscription: z.object({
    status: z.enum(SUBSCRIPTION_STATUSES),
    billing_cycle: z.enum(["monthly", "yearly"]),
    trial_ends_at: z.string().nullable(),
    current_period_start: z.string(),
    current_period_end: z.string(),
    grace_ends_at: z.string().nullable(),
    read_only_ends_at: z.string().nullable(),
    cancel_at_period_end: z.boolean(),
    provider: z.string(),
  }),
  price: z.object({ amount, currency: z.string() }).nullable(),
  plan_modules: z.array(z.string()),
  addons: z.array(
    z.object({
      type: z.enum(["module", "quota_pack"]),
      ref_key: z.string(),
      quantity: z.number(),
      unit_amount: amount,
      currency: z.string(),
    }),
  ),
  limits: z.array(
    z.object({
      metric: z.string(),
      name: z.string(),
      type: z.enum(["gauge", "period"]),
      unit: z.enum(["count", "bytes", "inr"]),
      used: z.number(),
      soft: z.number().nullable(),
      hard: z.number().nullable(),
      overridden: z.boolean(),
    }),
  ),
  events: z.array(
    z.object({
      type: z.string(),
      from: z.string().nullable(),
      to: z.string().nullable(),
      at: z.string(),
    }),
  ),
});

export interface SubscriptionOverview {
  plan: { key: string; name: string; description: string | null; isCustom: boolean };
  status: SubscriptionStatus;
  billingCycle: "monthly" | "yearly";
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  graceEndsAt: string | null;
  readOnlyEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  price: { amount: number; currency: string } | null;
  planModules: string[];
  addons: { type: "module" | "quota_pack"; key: string; quantity: number; unitAmount: number }[];
  limits: {
    metric: string;
    name: string;
    type: "gauge" | "period";
    unit: "count" | "bytes" | "inr";
    used: number;
    soft: number | null;
    hard: number | null;
    overridden: boolean;
  }[];
  events: { type: string; from: string | null; to: string | null; at: string }[];
}

/** null when the business has no live subscription. */
export async function getSubscriptionOverview(
  client: Client,
  tenantId: string,
): Promise<SubscriptionOverview | null> {
  const { data, error } = await client.rpc("subscription_overview", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error);
  if (data === null) return null;
  const parsed = overviewSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("subscription_overview returned an unexpected shape"),
    });
  }
  const { plan, subscription: s, ...rest } = parsed.data;
  return {
    plan: {
      key: plan.key,
      name: plan.name,
      description: plan.description,
      isCustom: plan.is_custom,
    },
    status: s.status,
    billingCycle: s.billing_cycle,
    trialEndsAt: s.trial_ends_at,
    currentPeriodStart: s.current_period_start,
    currentPeriodEnd: s.current_period_end,
    graceEndsAt: s.grace_ends_at,
    readOnlyEndsAt: s.read_only_ends_at,
    cancelAtPeriodEnd: s.cancel_at_period_end,
    price: rest.price,
    planModules: rest.plan_modules,
    addons: rest.addons.map((a) => ({
      type: a.type,
      key: a.ref_key,
      quantity: a.quantity,
      unitAmount: a.unit_amount,
    })),
    limits: rest.limits,
    events: rest.events,
  };
}
