"use server";

// Invoices and their payments from the workspace pages (FR-CORE-06/07). Same
// guards and services as POST /api/v1/invoices/{id}/cancel,
// /api/v1/invoices/{id}/payments and /api/v1/payments/{id}/reverse; the
// database functions check again.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { cancelInvoiceSchema, recordPaymentsSchema, reversePaymentSchema } from "@/modules/core";
import {
  cancelInvoice,
  getInvoice,
  getPayment,
  recordPayments,
  reversePayment,
  type PaymentsRecorded,
} from "@/modules/core/server";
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

export async function recordPaymentsAction(
  invoiceId: string,
  values: unknown,
): Promise<ActionResult<PaymentsRecorded>> {
  return runAction("invoices.payments", async () => {
    const ctx = await getActionContext();
    const input = recordPaymentsSchema.parse(values);
    const invoice = await getInvoice(ctx.client, ctx.tenant.id, z.uuid().parse(invoiceId));
    requireAccess(ctx, {
      module: "core",
      permission: "core.payment.create",
      branchId: invoice.branchId,
    });
    const recorded = await recordPayments(ctx.client, invoice.id, input);
    refresh();
    return recorded;
  });
}

export async function reversePaymentAction(
  paymentId: string,
  values: unknown,
): Promise<ActionResult> {
  return runAction("payments.reverse", async () => {
    const ctx = await getActionContext();
    const { reason } = reversePaymentSchema.parse(values);
    const payment = await getPayment(ctx.client, ctx.tenant.id, z.uuid().parse(paymentId));
    requireAccess(ctx, {
      module: "core",
      permission: "core.payment.update",
      branchId: payment.branchId,
    });
    await reversePayment(ctx.client, payment.id, reason);
    refresh();
    return undefined;
  });
}
