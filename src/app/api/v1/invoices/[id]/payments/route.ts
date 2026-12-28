// /api/v1/invoices/{id}/payments (FR-CORE-07)
//   GET   the invoice's payments, oldest first (core.payment.view)
//   POST  { payments: [{ method, customerMembershipId?, amount, reference?, notes? }],
//         idempotencyKey? }; method "membership" pays from that one's balance:
//         one payment or a split, never more than the balance; the invoice's
//         amount paid and status move with it (core.payment.create in the
//         invoice's branch). The same idempotencyKey returns the first batch.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { recordPaymentsSchema } from "@/modules/core";
import { getInvoice, listInvoicePayments, recordPayments } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/invoices/[id]/payments">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "core", permission: "core.payment.view" });
    return { data: await listInvoicePayments(ctx.client, ctx.tenant.id, id) };
  },
  { name: "/api/v1/invoices/[id]/payments" },
);

export const POST = route(
  async (request, context: RouteContext<"/api/v1/invoices/[id]/payments">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, recordPaymentsSchema);
    const invoice = await getInvoice(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "core",
      permission: "core.payment.create",
      branchId: invoice.branchId,
    });
    const recorded = await recordPayments(ctx.client, id, input);
    return Response.json(recorded, { status: 201 });
  },
  { name: "/api/v1/invoices/[id]/payments" },
);
