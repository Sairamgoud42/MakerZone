// GET /api/v1/reports/{report}/export?format=xlsx|csv|pdf&from=&to=&branchId=&interval=
// (Task 8.3, FR-RPT-07): a report as a file, Excel with every table, CSV with
// the main one, or PDF with every table under the business's name, the dates
// and the branch. reporting.report.export and what seeing the report needs;
// audited (report.exported).
import { z } from "zod";

import { downloadResponse, parseParams, parseQuery, route } from "@/lib/http";
import { reportExportFormatSchema, reportKeySchema, reportQuerySchema } from "@/modules/reporting";
import { exportReport } from "@/modules/reporting/server";
import { getRequestContext } from "@/modules/tenants/server";

import { requireReportAccess } from "../access";

const paramsSchema = z.object({ report: reportKeySchema });
const querySchema = reportQuerySchema.safeExtend({ format: reportExportFormatSchema });

/** A PDF of a year's customers takes a few seconds to lay out. */
export const maxDuration = 60;

export const GET = route(
  async (request, context: RouteContext<"/api/v1/reports/[report]/export">) => {
    const ctx = await getRequestContext(request);
    const { report } = await parseParams(context.params, paramsSchema);
    const { format, ...query } = parseQuery(request, querySchema);
    requireReportAccess(ctx, report, "reporting.report.view", query.branchId);
    requireReportAccess(ctx, report, "reporting.report.export", query.branchId);
    return downloadResponse(
      await exportReport(ctx.client, ctx.tenant.id, report, query, format, {
        businessName: ctx.tenant.displayName,
      }),
    );
  },
  { name: "/api/v1/reports/[report]/export" },
);
