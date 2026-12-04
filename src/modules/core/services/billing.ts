/**
 * A bill from the billing screen (Task 6.10): the invoice (create_invoice),
 * then what the customer paid with it (record_payments), in that order.
 *
 * Payments are worked out from the saved invoice's total, so a payment with
 * no amount covers exactly what the engine charged. Both steps are
 * idempotent: a retried bill returns the same invoice and the same payments.
 * If the invoice is saved but the payment can't be recorded, the bill is
 * still returned, with the reason, so the cashier can record it from the
 * invoice instead of billing twice.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toAppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

import { resolvePayments, type CreateBillInput } from "../billing";
import type { InvoiceStatus } from "../invoices";
import { createInvoice, getInvoice } from "./invoices";
import { recordPayments } from "./payments";

type Client = SupabaseClient<Database>;

export interface BillCreated {
  id: string;
  invoiceNumber: string;
  docType: "tax_invoice" | "bill_of_supply";
  grandTotal: number;
  amountPaid: number;
  balance: number;
  status: InvoiceStatus;
  currency: string;
  /** Set when the bill was saved but its payment was not recorded. */
  paymentError: string | null;
}

export async function createBill(
  client: Client,
  tenantId: string,
  input: CreateBillInput,
): Promise<BillCreated> {
  const id = await createInvoice(client, tenantId, input.invoice);
  const invoice = await getInvoice(client, tenantId, id);

  let amountPaid = invoice.amountPaid;
  let status = invoice.status;
  let paymentError: string | null = null;
  const payments =
    invoice.status === "cancelled" ? [] : resolvePayments(invoice.grandTotal, input.payments);
  if (payments.length > 0) {
    try {
      const recorded = await recordPayments(client, id, {
        payments,
        idempotencyKey: input.invoice.idempotencyKey && `${input.invoice.idempotencyKey}:pay`,
      });
      amountPaid = recorded.amountPaid;
      status = recorded.status;
    } catch (error) {
      const failure = toAppError(error);
      if (failure.isServerError) {
        logger.error("bill saved, payment failed", {
          invoice_id: id,
          err: failure.cause ?? failure,
        });
      }
      paymentError = failure.isServerError ? "The payment couldn't be recorded." : failure.message;
    }
  }

  return {
    id,
    invoiceNumber: invoice.invoiceNumber,
    docType: invoice.docType,
    grandTotal: invoice.grandTotal,
    amountPaid,
    balance: Math.round((invoice.grandTotal - amountPaid) * 100) / 100,
    status,
    currency: invoice.currency,
    paymentError,
  };
}
