"use server";

// Suspend / reactivate / close a business from its admin page (Super Admins).
// Same service as POST /api/v1/admin/tenants/{id}/{action}.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { dispatchSoon } from "@/modules/notifications/server";
import { STATUS_ACTIONS, tenantStatusChangeSchema, type StatusAction } from "@/modules/saas";
import { setTenantStatus } from "@/modules/saas/server";
import { invalidateHostCache } from "@/modules/tenants/server";

import { requireAdminAction } from "../../_lib/require-admin-action";

const inputSchema = tenantStatusChangeSchema.extend({
  tenantId: z.uuid(),
  action: z.enum(Object.keys(STATUS_ACTIONS) as [StatusAction, ...StatusAction[]]),
});

export async function changeTenantStatusAction(values: unknown): Promise<ActionResult> {
  return runAction("admin.tenants.status", async () => {
    const input = inputSchema.parse(values);
    const ctx = await requireAdminAction(["super_admin"]);

    await setTenantStatus(ctx.client, input.tenantId, STATUS_ACTIONS[input.action], input.reason);
    invalidateHostCache();
    dispatchSoon();
    refresh();
    return undefined;
  });
}
