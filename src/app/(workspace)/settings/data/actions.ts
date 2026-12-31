"use server";

// Data exports from the settings page (Task 12.6). Same guard and services
// as /api/v1/data-exports; the database checks the owner again and audits.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { requestDataExport, startDataExportSoon } from "@/modules/privacy/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function requestDataExportAction(): Promise<ActionResult<{ id: string }>> {
  return runAction("data_export.request", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.settings.view",
      allowInactiveSubscription: true,
    });
    const id = await requestDataExport(ctx.client, ctx.tenant.id);
    startDataExportSoon();
    refresh();
    return { id };
  });
}
