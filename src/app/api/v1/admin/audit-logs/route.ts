// GET /api/v1/admin/audit-logs?business&actor&action&from&to&scope&views&limit&cursor
// (FR-SA-13): the audit trail across businesses, newest first, { data, nextCursor }.
// Platform admins with MFA; each search is itself audited.
import { parseQuery, route } from "@/lib/http";
import { listAuditQuerySchema } from "@/modules/saas";
import { getAdminContext, listAuditLogs } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return listAuditLogs(ctx.client, parseQuery(request, listAuditQuerySchema));
  },
  { name: "/api/v1/admin/audit-logs" },
);
