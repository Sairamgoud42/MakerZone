// GET /api/v1/invoices/{id}: the invoice with its lines, GST split and the
// seller / buyer snapshots (core.invoice.view in its branch; 404 otherwise).
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getInvoice } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/invoices/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.invoice.view" });
    return getInvoice(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/invoices/[id]" },
);
