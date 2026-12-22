// GET /api/v1/admin/payments?search&from&to&limit&cursor (Task 9.9, FR-SA-08):
// subscription payments across businesses, newest first, with their refunds
// and GST invoice: { data, nextCursor, summary }. from and to are India dates,
// both included. Platform admins with MFA (Support Admins too: §15.3).
import { parseQuery, route } from "@/lib/http";
import { listPaymentsQuerySchema } from "@/modules/saas";
import { getAdminContext, listPayments } from "@/modules/saas/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return listPayments(ctx.client, parseQuery(request, listPaymentsQuerySchema));
  },
  { name: "/api/v1/admin/payments" },
);
