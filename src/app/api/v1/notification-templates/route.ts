// GET /api/v1/notification-templates (§8.F, Task 10.3): the texts of the
// emails the business's customers get, which it may change.
//   { data: [{ eventKey, channel, locale, label, description, variables,
//              default: { subject, body }, custom: { subject, body, updatedAt } | null }] }
//   (notifications.template.view). custom null: the default text is used.
import { route } from "@/lib/http";
import { listNotificationTemplates } from "@/modules/notifications/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "notifications", permission: "notifications.template.view" });
    return { data: await listNotificationTemplates(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/notification-templates" },
);
