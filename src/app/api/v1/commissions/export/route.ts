// GET /api/v1/commissions/export?format=xlsx|csv&from=&to=&branchId=&staffId=
// (Task 11.3): the commission report as a file, Excel with every line or CSV
// with the totals. salon.commission.export; audited (report.exported).
import { downloadResponse, parseQuery, route } from "@/lib/http";
import { spreadsheetFormatSchema } from "@/modules/core";
import { commissionQuerySchema } from "@/modules/salon";
import { exportCommissions } from "@/modules/salon/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const querySchema = commissionQuerySchema.safeExtend({ format: spreadsheetFormatSchema });

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const { format, ...query } = parseQuery(request, querySchema);
    requireAccess(ctx, {
      module: "salon",
      permission: "salon.commission.export",
      branchId: query.branchId,
    });
    return downloadResponse(await exportCommissions(ctx.client, ctx.tenant.id, query, format));
  },
  { name: "/api/v1/commissions/export" },
);
