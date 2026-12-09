import "server-only";

import type { ReportKey } from "@/modules/reporting";
import { requireAccess, type RequestContext } from "@/modules/tenants/server";

/**
 * Seeing or downloading a report: the Reports & Analytics module and the
 * permission, in the branch when one is asked for. The appointments report
 * also needs the Appointments module on; the customers report also needs
 * core.customer.view (it names customers).
 */
export function requireReportAccess(
  ctx: RequestContext,
  report: ReportKey,
  permission: "reporting.report.view" | "reporting.report.export",
  branchId: string | undefined,
): void {
  requireAccess(ctx, { module: "reporting", permission, branchId });
  if (report === "appointments") {
    // The module check alone: the permission was just checked.
    requireAccess(ctx, { module: "appointments", permission });
  }
  if (report === "customers") {
    requireAccess(ctx, { module: "core", permission: "core.customer.view" });
  }
}
