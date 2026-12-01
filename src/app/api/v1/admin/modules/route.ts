// GET /api/v1/admin/modules (FR-SA-03): the module catalogue with dependencies,
// plans and usage. Platform admins with MFA.
import { route } from "@/lib/http";
import { getAdminContext, listModules } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listModules(ctx.client) };
  },
  { name: "/api/v1/admin/modules" },
);
