"use server";

// Invoices and their payments from the workspace pages (FR-CORE-06/07). Same
// guards and services as POST /api/v1/invoices/{id}/cancel,
// /api/v1/invoices/{id}/payments and /api/v1/payments/{id}/reverse; the
// database functions check again.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import {
  cancelInvoiceSchema,
  createBillSchema,
  issueApprovalSchema,
  recordPaymentsSchema,
  reversePaymentSchema,
} from "@/modules/core";
import {
  cancelInvoice,
  createBill,
  getInvoice,
  getPayment,
  issueDiscountApproval,
  recordPayments,
  reversePayment,
  type BillCreated,
  type DiscountApproval,
  type PaymentsRecorded,
} from "@/modules/core/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

/**
 * The billing screen's Charge / Save: the invoice and the payments taken with
 * it. Both permissions are checked before anything is saved, so a cashier
 * who can't take payments never leaves a half-done bill.
 */
export async function createBillAction(values: unknown): Promise<ActionResult<BillCreated>> {
  return runAction("invoices.bill", async () => {
    const ctx = await getActionContext();
    const input = createBillSchema.parse(values);
    const branchId = input.invoice.branchId;
    requireAccess(ctx, { module: "core", permission: "core.invoice.create", branchId });
    if (input.payments.length > 0) {
      requireAccess(ctx, { module: "core", permission: "core.payment.create", branchId });
    }
    return createBill(ctx.client, ctx.tenant.id, input);
  });
}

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

/** A one-time discount approval code for a branch (shown once). */
export async function issueDiscountApprovalAction(
  values: unknown,
): Promise<ActionResult<DiscountApproval>> {
  return runAction("invoices.discount_approval", async () => {
    const ctx = await getActionContext();
    const input = issueApprovalSchema.parse(values);
    requireAccess(ctx, {
      module: "core",
      permission: "core.discount.approve",
      branchId: input.branchId,
    });
    return issueDiscountApproval(ctx.client, ctx.tenant.id, input);
  });
}
