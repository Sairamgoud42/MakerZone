"use server";

// Data exports (Task 12.6) and account deletion (Task 12.7) from the settings
// page. Same guards and services as /api/v1/data-exports and
// /api/v1/account-deletion; the database checks the owner again and audits.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { dispatchSoon } from "@/modules/notifications/server";
import { requestAccountDeletionSchema } from "@/modules/privacy";
import {
  cancelAccountDeletion,
  requestAccountDeletion,
  requestDataExport,
  startDataExportSoon,
} from "@/modules/privacy/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const VIEW = {
  module: "business_admin",
  permission: "business_admin.settings.view",
  allowInactiveSubscription: true,
} as const;
const MANAGE = { ...VIEW, permission: "business_admin.settings.manage" } as const;

export async function requestDataExportAction(): Promise<ActionResult<{ id: string }>> {
  return runAction("data_export.request", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, VIEW);
    const id = await requestDataExport(ctx.client, ctx.tenant.id);
    startDataExportSoon();
    refresh();
    return { id };
  });
}

export async function requestAccountDeletionAction(
  values: unknown,
): Promise<ActionResult<{ scheduledFor: string }>> {
  return runAction("account_deletion.request", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    const input = requestAccountDeletionSchema.parse(values);
    const deletion = await requestAccountDeletion(ctx.client, ctx.tenant.id, input);
    dispatchSoon(); // the owners' emails
    refresh();
    return { scheduledFor: deletion.scheduledFor };
  });
}

export async function cancelAccountDeletionAction(): Promise<ActionResult<null>> {
  return runAction("account_deletion.cancel", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    await cancelAccountDeletion(ctx.client, ctx.tenant.id);
    dispatchSoon();
    refresh();
    return null;
  });
}
