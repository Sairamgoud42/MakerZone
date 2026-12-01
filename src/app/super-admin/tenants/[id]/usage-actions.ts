"use server";

// Limit overrides from the business page (Super Admins). Same services as
// /api/v1/admin/tenants/{id}/limit-overrides/{metric}.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { limitOverrideSchema, MODULE_KEY, reasonSchema } from "@/modules/saas";
import { removeLimitOverride, setLimitOverride } from "@/modules/saas/server";

import { requireAdminAction } from "../../_lib/require-admin-action";

const tenantId = z.uuid();
const metricKey = z.string().regex(MODULE_KEY);

export async function setLimitOverrideAction(
  id: string,
  metric: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("admin.limit_override.set", async () => {
    const ctx = await requireAdminAction(["super_admin"]);
    await setLimitOverride(
      ctx.client,
      tenantId.parse(id),
      metricKey.parse(metric),
      limitOverrideSchema.parse(values),
    );
    refresh();
    return undefined;
  });
}

export async function removeLimitOverrideAction(
  id: string,
  metric: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("admin.limit_override.remove", async () => {
    const ctx = await requireAdminAction(["super_admin"]);
    const { reason } = reasonSchema.parse(values);
    await removeLimitOverride(ctx.client, tenantId.parse(id), metricKey.parse(metric), reason);
    refresh();
    return undefined;
  });
}
