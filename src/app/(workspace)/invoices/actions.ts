"use server";

// Invoices from the workspace pages (FR-CORE-06). Same guard and service as
// POST /api/v1/invoices/{id}/cancel; cancel_invoice checks again.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { cancelInvoiceSchema } from "@/modules/core";
import { cancelInvoice, getInvoice } from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

export async function cancelInvoiceAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("invoices.cancel", async () => {
    const ctx = await getActionContext();
    const { reason } = cancelInvoiceSchema.parse(values);
    const invoice = await getInvoice(ctx.client, ctx.tenant.id, z.uuid().parse(id));
    requireAccess(ctx, {
      module: "core",
      permission: "core.invoice.update",
      branchId: invoice.branchId,
    });
    await cancelInvoice(ctx.client, invoice.id, reason);
    refresh();
    return undefined;
  });
}
