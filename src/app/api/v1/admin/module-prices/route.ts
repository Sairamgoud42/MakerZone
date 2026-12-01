// GET /api/v1/admin/module-prices (FR-SA-04): sellable and add-on modules with
// their current prices. Platform admins with MFA.
import { route } from "@/lib/http";
import { getAdminContext, listModulePrices } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listModulePrices(ctx.client) };
  },
  { name: "/api/v1/admin/module-prices" },
);
