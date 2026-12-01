"use server";

// Plan and price changes from the admin pages (Super Admins). Same services as
// the /api/v1/admin/plans and /api/v1/admin/module-prices routes.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  BILLING_CYCLES,
  FEATURE_KEY,
  MODULE_KEY,
  PLAN_KEY,
  planFeatureSchema,
  planLimitSchema,
  planModulesSchema,
  priceSchema,
  savePlanSchema,
} from "@/modules/saas";
import {
  savePlan,
  setModulePrice,
  setPlanFeature,
  setPlanLimit,
  setPlanModules,
  setPlanPrice,
} from "@/modules/saas/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const planKey = z.string().max(50).regex(PLAN_KEY, {
  error: "Use lowercase letters, digits and underscores, starting with a letter.",
});
const cycle = z.enum(BILLING_CYCLES);
type Recomputed = { businessesRecomputed: number };

const superAdmin = () => requireAdminAction(["super_admin"]);

export async function createPlanAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("admin.plans.create", async () => {
    const input = z.object({ key: planKey, name: z.string().trim().min(1).max(100) }).parse(values);
    const ctx = await superAdmin();
    await savePlan(ctx.client, input.key, { name: input.name, isPublic: false });
    return input.key;
  });
  if (result.ok) redirect(`/plans/${result.data}`);
  return result;
}

export async function savePlanAction(key: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.plans.save", async () => {
    const ctx = await superAdmin();
    await savePlan(ctx.client, planKey.parse(key), savePlanSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function setPlanPriceAction(
  key: string,
  billingCycle: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("admin.plans.price", async () => {
    const ctx = await superAdmin();
    const { amount } = priceSchema.parse(values);
    await setPlanPrice(ctx.client, planKey.parse(key), cycle.parse(billingCycle), amount);
    refresh();
    return undefined;
  });
}

export async function setPlanModulesAction(
  key: string,
  values: unknown,
): Promise<ActionResult<Recomputed>> {
  return runAction("admin.plans.modules", async () => {
    const ctx = await superAdmin();
    const { modules } = planModulesSchema.parse(values);
    const result = await setPlanModules(ctx.client, planKey.parse(key), modules);
    refresh();
    return result;
  });
}

export async function setPlanFeatureAction(
  key: string,
  feature: string,
  values: unknown,
): Promise<ActionResult<Recomputed>> {
  return runAction("admin.plans.feature", async () => {
    const ctx = await superAdmin();
    const featureKey = z
      .string()
      .regex(FEATURE_KEY, { error: "Use module.feature, e.g. appointments.recurring." })
      .parse(feature);
    const input = values === null ? null : planFeatureSchema.parse(values);
    const result = await setPlanFeature(
      ctx.client,
      planKey.parse(key),
      featureKey,
      input?.enabled ?? null,
      input?.value,
    );
    refresh();
    return result;
  });
}

export async function setPlanLimitAction(
  key: string,
  metric: string,
  values: unknown,
): Promise<ActionResult<Recomputed>> {
  return runAction("admin.plans.limit", async () => {
    const ctx = await superAdmin();
    const result = await setPlanLimit(
      ctx.client,
      planKey.parse(key),
      z.string().regex(MODULE_KEY).parse(metric),
      planLimitSchema.parse(values),
    );
    refresh();
    return result;
  });
}

export async function setModulePriceAction(
  moduleKey: string,
  billingCycle: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("admin.module_prices.set", async () => {
    const ctx = await superAdmin();
    const { amount } = priceSchema.parse(values);
    await setModulePrice(
      ctx.client,
      z.string().regex(MODULE_KEY).parse(moduleKey),
      cycle.parse(billingCycle),
      amount,
    );
    refresh();
    return undefined;
  });
}
