// /api/v1/notification-settings (§8.F, Task 10.2): the channels the business
// messages its customers on.
//   GET    { data: [{ channel, enabled, remindersReady, available, updatedAt }] }
//          for email, sms and whatsapp (notifications.template.view).
//          remindersReady: appointment reminders can go on it (its template is
//          registered); available: the platform can send on it
//   PATCH  { channel, enabled }: turns one on or off; upcoming reminders
//          follow (notifications.template.manage); { data } as for GET.
//          409 when SMS or WhatsApp isn't set up on the platform
import { parseJson, route } from "@/lib/http";
import { notificationChannelInputSchema } from "@/modules/notifications";
import { getNotificationSettings, setNotificationChannel } from "@/modules/notifications/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "notifications", permission: "notifications.template.view" });
    return { data: await getNotificationSettings(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/notification-settings" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, notificationChannelInputSchema);
    requireAccess(ctx, { module: "notifications", permission: "notifications.template.manage" });
    return { data: await setNotificationChannel(ctx.client, ctx.tenant.id, input) };
  },
  { name: "/api/v1/notification-settings" },
);
