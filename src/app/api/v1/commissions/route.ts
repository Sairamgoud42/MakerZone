// GET /api/v1/commissions?from=&to=&branchId=&staffId= (Task 11.3): what staff
// earned on the business's dates from..to (YYYY-MM-DD, at most 366 days), and
// the newest 200 lines behind it. The caller's branches, or only what they
// earned themselves (salon.commission.view, by its scope).
import { parseQuery, route } from "@/lib/http";
import { COMMISSION_LINES_SHOWN, commissionQuerySchema } from "@/modules/salon";
import { getCommissionReport } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, commissionQuerySchema);
    requireAccess(ctx, {
      module: "salon",
      permission: "salon.commission.view",
      branchId: query.branchId,
    });
    return getCommissionReport(ctx.client, ctx.tenant.id, query, {
      lines: COMMISSION_LINES_SHOWN,
    });
  },
  { name: "/api/v1/commissions" },
);
