// GET /api/v1/payments/summary?from=&to=&branchId= (FR-CORE-07)
// Completed payments by method between two dates (up to a year), summed in
// the database: { methods: [{ method, count, total }], count, total }.
import { parseQuery, route } from "@/lib/http";
import { paymentSummaryQuerySchema } from "@/modules/core";
import { getPaymentSummary } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.payment.view" });
    const query = parseQuery(request, paymentSummaryQuerySchema);
    return getPaymentSummary(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/payments/summary" },
);
