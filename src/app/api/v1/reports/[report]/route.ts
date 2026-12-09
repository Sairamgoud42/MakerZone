// /api/v1/reports/{sales|appointments|staff|services|customers} (FR-RPT-02 –
// FR-RPT-06, Task 8.3), with the Reports & Analytics module
//   GET  ?from=&to=&branchId=&interval= a report for the business's dates
//        from..to (YYYY-MM-DD, at most 366 days). Branches where the caller
//        may see reports; branchId narrows to one of those
//        (reporting.report.view). interval (day | month) splits sales and
//        appointments. The appointments report needs the Appointments module;
//        the customers report needs core.customer.view too.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { reportKeySchema, reportQuerySchema } from "@/modules/reporting";
import { getReport } from "@/modules/reporting/server";
import { getRequestContext } from "@/modules/tenants/server";

import { requireReportAccess } from "./access";

const paramsSchema = z.object({ report: reportKeySchema });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/reports/[report]">) => {
    const ctx = await getRequestContext(request);
    const { report } = await parseParams(context.params, paramsSchema);
    const query = parseQuery(request, reportQuerySchema);
    requireReportAccess(ctx, report, "reporting.report.view", query.branchId);
    return getReport(ctx.client, ctx.tenant.id, report, query);
  },
  { name: "/api/v1/reports/[report]" },
);
