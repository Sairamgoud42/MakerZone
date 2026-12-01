// GET /api/v1/admin/tenants?search&status&limit&cursor (FR-SA-02): businesses,
// newest first, { data, nextCursor }. Platform admins with MFA.
import { parseQuery, route } from "@/lib/http";
import { listTenantsQuerySchema } from "@/modules/saas";
import { getAdminContext, listTenants } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return listTenants(ctx.client, parseQuery(request, listTenantsQuerySchema));
  },
  { name: "/api/v1/admin/tenants" },
);
