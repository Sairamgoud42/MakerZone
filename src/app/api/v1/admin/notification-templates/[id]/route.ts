// PATCH /api/v1/admin/notification-templates/{id} (Task 10.3)
// { subject, body, providerTemplateId, isActive, reason }: changes a platform
// template. providerTemplateId registers an SMS (MSG91 template id) or
// WhatsApp (template name) template; null: not registered. Super Admins;
// audited. Reminders follow a registration or a template turned on or off.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { platformTemplateInputSchema } from "@/modules/notifications";
import { adminSaveNotificationTemplate } from "@/modules/notifications/server";
import { getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/admin/notification-templates/[id]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, platformTemplateInputSchema);
    await adminSaveNotificationTemplate(ctx.client, id, input);
    return undefined;
  },
  { name: "/api/v1/admin/notification-templates/[id]" },
);
