// GET /api/v1/admin/revenue?months (Task 9.9, FR-SA-09): MRR, ARR, ARPU,
// churn, failed payments, the plan and cycle mix, and a month-by-month series
// (12 months by default, this one included). Super Admins with MFA (§15.3).
import { parseQuery, route } from "@/lib/http";
import { revenueQuerySchema } from "@/modules/saas";
import { getAdminContext, getRevenue } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    return getRevenue(ctx.client, parseQuery(request, revenueQuerySchema));
  },
  { name: "/api/v1/admin/revenue" },
);
