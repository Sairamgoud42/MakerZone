// GET /api/v1/admin/notification-templates (Task 10.3): the platform's
// templates, every event, channel and locale, with their registration
// (providerTemplateId) and how many businesses use their own text.
// Platform admins with MFA.
import { route } from "@/lib/http";
import { adminListNotificationTemplates } from "@/modules/notifications/server";
import { getAdminContext } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await adminListNotificationTemplates(ctx.client) };
  },
  { name: "/api/v1/admin/notification-templates" },
);
