// /api/v1/customer-reminders/settings (FR-CRM-08, Task 11.10), with the CRM module
//   GET  { birthday, anniversary, revisit, revisitAfterDays, sendHour }: which
//        greetings and re-visit reminders go to customers, and when
//        (crm.note.view)
//   PUT  any of those (revisitAfterDays 7–365, sendHour 6–21): changes them
//        (crm.note.update); 200 with the settings
import { parseJson, route } from "@/lib/http";
import { customerReminderSettingsSchema } from "@/modules/crm";
import { getCustomerReminderSettings, setCustomerReminderSettings } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return getCustomerReminderSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/customer-reminders/settings" },
);

export const PUT = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, customerReminderSettingsSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.update" });
    return setCustomerReminderSettings(ctx.client, ctx.tenant.id, input);
  },
  { name: "/api/v1/customer-reminders/settings" },
);
