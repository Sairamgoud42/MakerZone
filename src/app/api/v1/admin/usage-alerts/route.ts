// GET /api/v1/admin/usage-alerts: active businesses at or over a warning level
// or hard limit, the fullest first. Platform admins with MFA.
import { route } from "@/lib/http";
import { getAdminContext, listUsageAlerts } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listUsageAlerts(ctx.client) };
  },
  { name: "/api/v1/admin/usage-alerts" },
);
