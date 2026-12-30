"use server";

// Customer reminder settings from the workspace (Task 11.10). Same guards and
// service as PUT /api/v1/customer-reminders/settings; the database function
// checks again and audits.
import { refresh } from "next/cache";

import { runAction, type ActionResult } from "@/lib/http";
import { customerReminderSettingsSchema } from "@/modules/crm";
import { setCustomerReminderSettings } from "@/modules/crm/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function saveCustomerReminderSettingsAction(values: unknown): Promise<ActionResult> {
  return runAction("customer_reminders.settings", async () => {
    const ctx = await getActionContext();
    const input = customerReminderSettingsSchema.parse(values);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    await setCustomerReminderSettings(ctx.client, ctx.tenant.id, input);
    refresh();
    return undefined;
  });
}
