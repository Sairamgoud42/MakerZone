// /api/v1/notification-templates/{eventKey}/{channel} (§8.F, Task 10.3): the
// business's own text for one message (notifications.template.update).
//   PUT     { locale?, subject, body }: used instead of the default from now
//           on, by messages already queued too; { data } (as one entry of
//           GET /api/v1/notification-templates). 422 for a variable the
//           message doesn't have, or a message whose text can't be changed
//   DELETE  ?locale=: back to the default text; { data }
import { parseJson, parseParams, parseQuery, route } from "@/lib/http";
import {
  notificationTemplateInputSchema,
  templateKeySchema,
  templateLocaleQuerySchema,
} from "@/modules/notifications";
import {
  resetNotificationTemplate,
  saveNotificationTemplate,
} from "@/modules/notifications/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

type Context = RouteContext<"/api/v1/notification-templates/[eventKey]/[channel]">;

export const PUT = route(
  async (request, context: Context) => {
    const ctx = await getRequestContext(request);
    const { eventKey, channel } = await parseParams(context.params, templateKeySchema);
    const input = await parseJson(request, notificationTemplateInputSchema);
    requireAccess(ctx, { module: "notifications", permission: "notifications.template.update" });
    return {
      data: await saveNotificationTemplate(ctx.client, ctx.tenant.id, eventKey, channel, input),
    };
  },
  { name: "/api/v1/notification-templates/[eventKey]/[channel]" },
);

export const DELETE = route(
  async (request, context: Context) => {
    const ctx = await getRequestContext(request);
    const { eventKey, channel } = await parseParams(context.params, templateKeySchema);
    const { locale } = parseQuery(request, templateLocaleQuerySchema);
    requireAccess(ctx, { module: "notifications", permission: "notifications.template.update" });
    return {
      data: await resetNotificationTemplate(ctx.client, ctx.tenant.id, eventKey, channel, locale),
    };
  },
  { name: "/api/v1/notification-templates/[eventKey]/[channel]" },
);
