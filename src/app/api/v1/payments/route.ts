// GET /api/v1/payments?invoiceId=&branchId=&method=&from=&to=&page= (FR-CORE-07)
// Payments newest first, in the branches the caller may see (core.payment.view).
import { parseQuery, route } from "@/lib/http";
import { listPaymentsQuerySchema } from "@/modules/core";
import { listPayments } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.payment.view" });
    const query = parseQuery(request, listPaymentsQuerySchema);
    return listPayments(ctx.client, ctx.tenant.id, query);
  },
  { name: "/api/v1/payments" },
);
