// /api/v1/customers/{id}/summary (FR-CRM-04, Task 8.1), with the CRM module
//   GET  { appointments, invoices }: visits, no-shows, cancellations, what's
//        ahead, last and next visit; invoices' count, total, paid and due.
//        Each part covers the branches where the caller may see appointments /
//        invoices, and is null without any (core.customer.view)
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getCustomerSummary } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/customers/[id]/summary">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "crm", permission: "core.customer.view" });
    return getCustomerSummary(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/customers/[id]/summary" },
);
