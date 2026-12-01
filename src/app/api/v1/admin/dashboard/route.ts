// GET /api/v1/admin/dashboard: platform numbers for the Super Admin dashboard
// (FR-SA-01). Platform admins with MFA; admin_dashboard() checks again.
import { route } from "@/lib/http";
import { getAdminContext, getAdminDashboard } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return getAdminDashboard(ctx.client);
  },
  { name: "/api/v1/admin/dashboard" },
);
