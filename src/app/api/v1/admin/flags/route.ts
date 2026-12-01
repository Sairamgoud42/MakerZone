// GET /api/v1/admin/flags (FR-SA-12): feature flags with their global, plan
// and business rules. Platform admins with MFA.
import { route } from "@/lib/http";
import { getAdminContext, listFlags } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listFlags(ctx.client) };
  },
  { name: "/api/v1/admin/flags" },
);
