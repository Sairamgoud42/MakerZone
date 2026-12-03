// POST /api/v1/payments/{id}/reverse { reason } (FR-CORE-07)
// Marks the payment reversed (kept on record) and gives its amount back to
// the invoice's balance. core.payment.update in the payment's branch.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { reversePaymentSchema } from "@/modules/core";
import { getPayment, reversePayment } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/payments/[id]/reverse">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, reversePaymentSchema);
    const payment = await getPayment(ctx.client, ctx.tenant.id, id);
    requireAccess(ctx, {
      module: "core",
      permission: "core.payment.update",
      branchId: payment.branchId,
    });
    await reversePayment(ctx.client, id, reason);
    return getPayment(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/payments/[id]/reverse" },
);
