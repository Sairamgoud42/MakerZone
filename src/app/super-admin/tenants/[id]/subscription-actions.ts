"use server";

// Manual subscription changes from the business page (Super Admins). Same
// services as /api/v1/admin/tenants/{id}/subscription/*.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  addonChangeSchema,
  assignPlanSchema,
  compSchema,
  extendTrialSchema,
  MODULE_KEY,
} from "@/modules/saas";
import { assignPlan, compSubscription, extendTrial, setAddon } from "@/modules/saas/server";

import { requireAdminAction } from "../../_lib/require-admin-action";

const tenantId = z.uuid();
const superAdmin = () => requireAdminAction(["super_admin"]);

export async function assignPlanAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.subscription.assign", async () => {
    const ctx = await superAdmin();
    await assignPlan(ctx.client, tenantId.parse(id), assignPlanSchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function extendTrialAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.subscription.extend_trial", async () => {
    const ctx = await superAdmin();
    const { days, reason } = extendTrialSchema.parse(values);
    await extendTrial(ctx.client, tenantId.parse(id), days, reason);
    refresh();
    return undefined;
  });
}

export async function compAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.subscription.comp", async () => {
    const ctx = await superAdmin();
    const { days, reason } = compSchema.parse(values);
    await compSubscription(ctx.client, tenantId.parse(id), days, reason);
    refresh();
    return undefined;
  });
}

export async function setAddonAction(
  id: string,
  moduleKey: string,
  enabled: boolean,
  values: unknown,
): Promise<ActionResult> {
  return runAction("admin.subscription.addon", async () => {
    const ctx = await superAdmin();
    const { reason } = addonChangeSchema.parse(values);
    await setAddon(
      ctx.client,
      tenantId.parse(id),
      z.string().regex(MODULE_KEY).parse(moduleKey),
      enabled,
      reason,
    );
    refresh();
    return undefined;
  });
}
