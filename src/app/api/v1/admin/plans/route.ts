// GET /api/v1/admin/plans (FR-SA-05): every plan with its current prices,
// modules, features, limits and subscriber count. Platform admins with MFA.
import { route } from "@/lib/http";
import { getAdminContext, listPlans } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listPlans(ctx.client) };
  },
  { name: "/api/v1/admin/plans" },
);
