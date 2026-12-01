// GET /api/v1/admin/settings (FR-SA-11): platform settings. Platform admins with MFA.
import { route } from "@/lib/http";
import { getAdminContext, listSettings } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listSettings(ctx.client) };
  },
  { name: "/api/v1/admin/settings" },
);
