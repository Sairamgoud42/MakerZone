// POST /api/v1/invoices/{id}/cancel { reason } (FR-CORE-06)
// core.invoice.update in the invoice's branch. The number stays used; 409
// when payments were received (refund them first).
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { cancelInvoiceSchema } from "@/modules/core";
import { cancelInvoice, getInvoice } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/invoices/[id]/cancel">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, cancelInvoiceSchema);
    const invoice = await getInvoice(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "core",
      permission: "core.invoice.update",
      branchId: invoice.branchId,
    });
    await cancelInvoice(ctx.client, id, reason);
    return getInvoice(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/invoices/[id]/cancel" },
);
