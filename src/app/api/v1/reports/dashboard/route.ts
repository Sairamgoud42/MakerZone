// /api/v1/reports/dashboard (FR-RPT-01, Task 8.2), with the Reports & Analytics module
//   GET  ?from=&to=&branchId= the dashboard's figures for the business's dates
//        from..to (YYYY-MM-DD, at most 366 days), each with the period of the
//        same length just before: sales (invoiced, collected, due now, each
//        day), appointments (with the Appointments module, else null) and
//        customers (the whole business). Branches where the caller may see
//        reports; branchId narrows to one of those (reporting.report.view)
import { parseQuery, route } from "@/lib/http";
import { dashboardQuerySchema } from "@/modules/reporting";
import { getDashboardSummary } from "@/modules/reporting/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const query = parseQuery(request, dashboardQuerySchema);
    requireAccess(ctx, {
      module: "reporting",
      permission: "reporting.report.view",
      branchId: query.branchId,
    });
    const summary = await getDashboardSummary(ctx.client, ctx.tenant.id, query);
    return ctx.enabledModules.has("appointments") ? summary : { ...summary, appointments: null };
  },
  { name: "/api/v1/reports/dashboard" },
);
