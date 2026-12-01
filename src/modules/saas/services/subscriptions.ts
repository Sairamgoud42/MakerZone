/**
 * Manual subscription management for Super Admins (FR-SA-06, FR-SA-07):
 * assign a plan, extend a trial, comp free days, add or remove add-ons.
 * Through admin_* functions: reason required, audited, logged in the
 * subscription history, entitlements recomputed in the same transaction.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { AssignPlanInput } from "../validations";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ008: (e) => new AppError("CONFLICT", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
  },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const nullable = z.string().nullable();
const detailSchema = z
  .object({
    subscription: z
      .object({
        id: z.string(),
        plan_key: z.string(),
        status: z.string(),
        billing_cycle: z.enum(["monthly", "yearly"]),
        provider: z.string(),
        trial_ends_at: nullable,
        current_period_start: z.string(),
        current_period_end: z.string(),
        cancel_at_period_end: z.boolean(),
      })
      .nullable(),
    items: z.array(
      z.object({
        type: z.enum(["plan", "module", "quota_pack"]),
        key: z.string(),
        quantity: z.number(),
        unit_amount: z.coerce.number(),
        currency: z.string(),
      }),
    ),
    events: z.array(
      z.object({
        type: z.string(),
        from_status: nullable,
        to_status: nullable,
        payload: z.record(z.string(), z.unknown()),
        actor_email: nullable,
        at: z.string(),
      }),
    ),
    plans: z.array(z.object({ key: z.string(), name: z.string(), is_public: z.boolean() })),
    addons: z.array(z.object({ key: z.string(), name: z.string() })),
  })
  .transform((d) => ({
    subscription: d.subscription && {
      id: d.subscription.id,
      planKey: d.subscription.plan_key,
      status: d.subscription.status,
      billingCycle: d.subscription.billing_cycle,
      provider: d.subscription.provider,
      trialEndsAt: d.subscription.trial_ends_at,
      currentPeriodStart: d.subscription.current_period_start,
      currentPeriodEnd: d.subscription.current_period_end,
      cancelAtPeriodEnd: d.subscription.cancel_at_period_end,
    },
    items: d.items.map((i) => ({ ...i, unitAmount: i.unit_amount })),
    events: d.events.map((e) => ({
      type: e.type,
      fromStatus: e.from_status,
      toStatus: e.to_status,
      reason: typeof e.payload.reason === "string" ? e.payload.reason : null,
      payload: e.payload,
      actorEmail: e.actor_email,
      at: e.at,
    })),
    plans: d.plans.map((p) => ({ key: p.key, name: p.name, isPublic: p.is_public })),
    addons: d.addons,
  }));
export type AdminSubscription = z.infer<typeof detailSchema>;

export async function getSubscription(
  client: Client,
  tenantId: string,
): Promise<AdminSubscription> {
  const { data, error } = await client.rpc("admin_get_subscription", { p_tenant_id: tenantId });
  if (error) throw dbError(error);
  const parsed = detailSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_get_subscription returned an unexpected shape"),
    });
  }
  return parsed.data;
}

export async function assignPlan(client: Client, tenantId: string, input: AssignPlanInput) {
  const { data, error } = await client.rpc("admin_assign_plan", {
    p_tenant_id: tenantId,
    p_plan_key: input.planKey,
    p_billing_cycle: input.billingCycle,
    p_reason: input.reason,
  });
  if (error) throw dbError(error);
  return { subscriptionId: data };
}

/** Returns when the trial now ends. */
export async function extendTrial(client: Client, tenantId: string, days: number, reason: string) {
  const { data, error } = await client.rpc("admin_extend_trial", {
    p_tenant_id: tenantId,
    p_days: days,
    p_reason: reason,
  });
  if (error) throw dbError(error);
  return { trialEndsAt: data };
}

/** Returns when the paid period now ends. */
export async function compSubscription(
  client: Client,
  tenantId: string,
  days: number,
  reason: string,
) {
  const { data, error } = await client.rpc("admin_comp_subscription", {
    p_tenant_id: tenantId,
    p_days: days,
    p_reason: reason,
  });
  if (error) throw dbError(error);
  return { currentPeriodEnd: data };
}

export async function setAddon(
  client: Client,
  tenantId: string,
  moduleKey: string,
  enabled: boolean,
  reason: string,
): Promise<void> {
  const { error } = await client.rpc("admin_set_addon", {
    p_tenant_id: tenantId,
    p_module_key: moduleKey,
    p_enabled: enabled,
    p_reason: reason,
  });
  if (error) throw dbError(error);
}
