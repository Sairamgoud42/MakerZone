/**
 * GST invoices and credit notes for subscription payments (§16.3, Task 9.5).
 *
 * The database issues them (issue_subscription_invoices): a tax invoice for
 * every payment received and a credit note for every refund sent, numbered
 * without gaps, once the platform's billing details are set (Super Admin →
 * Settings). This file asks it to, right after a payment or refund and from
 * the hourly job, and reads one back (RLS: business_admin.subscription.view)
 * to draw its PDF. Nothing is stored: each download is drawn from the
 * document's snapshots, so it always matches what was issued.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { invoiceFileName } from "@/modules/core";
import { renderPdf } from "@/services/pdf";
import type { Database } from "@/types/database";

import { subscriptionInvoiceDocument } from "../pdf/subscription-invoice-document";

type Client = SupabaseClient<Database>;

const runSchema = z
  .object({
    invoices: z.number().int(),
    credit_notes: z.number().int(),
    waiting: z.number().int(),
    seller_missing: z.boolean(),
  })
  .transform((r) => ({
    invoices: r.invoices,
    creditNotes: r.credit_notes,
    /** Payments still without an invoice. */
    waiting: r.waiting,
    /** The platform's billing details aren't set, so nothing was issued. */
    sellerMissing: r.seller_missing,
  }));
export type InvoiceRun = z.infer<typeof runSchema>;

/** Issues every invoice and credit note owed, oldest first. */
export async function issueSubscriptionInvoices(): Promise<InvoiceRun> {
  const { data, error } = await getSupabaseAdminClient().rpc("issue_subscription_invoices");
  if (error) throw toAppErrorFromDatabase(error);
  const run = runSchema.parse(data);
  if (run.sellerMissing && run.waiting > 0) {
    logger.warn("subscription invoices wait for the platform's billing details", {
      waiting: run.waiting,
    });
  }
  return run;
}

/** After a payment or a refund: issue now. If that fails, the hourly job does. */
export async function issueInvoicesQuietly(fields: Record<string, unknown>): Promise<void> {
  try {
    await issueSubscriptionInvoices();
  } catch (cause) {
    logger.warn("subscription invoices not issued yet", {
      ...fields,
      error: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

// ── One document ───────────────────────────────────────────────────────────
const sellerSchema = z.object({
  legal_name: z.string(),
  gstin: z.string(),
  address: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
});
const buyerSchema = z.object({
  name: z.string(),
  address: z.record(z.string(), z.string()).optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
});
const linesSchema = z
  .array(z.object({ description: z.string(), amount: z.coerce.number() }))
  .min(1);

/** A tax invoice or credit note, as issued. */
export interface SubscriptionInvoice {
  id: string;
  kind: "invoice" | "credit_note";
  /** "MZ/26-27/00001", "MZCN/26-27/0001" */
  number: string;
  /** YYYY-MM-DD, India. */
  issueDate: string;
  /** The period paid for. */
  periodStart: string | null;
  periodEnd: string | null;
  seller: {
    legalName: string;
    gstin: string;
    address: string;
    email: string | null;
    phone: string | null;
  };
  buyer: {
    name: string;
    address: Record<string, string> | null;
    email: string | null;
    phone: string | null;
  };
  buyerGstin: string | null;
  /** 2-digit GST state code. */
  placeOfSupply: string;
  /** intra: CGST + SGST · inter: IGST */
  supply: "intra" | "inter";
  sacCode: string;
  /** Taxable values, GST-exclusive. */
  lines: { description: string; amount: number }[];
  currency: string;
  subtotal: number;
  taxRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  taxTotal: number;
  /** GST included: what was paid, or refunded. */
  total: number;
  /** invoice: the payment it is for. */
  payment: { paidAt: string; method: string | null; reference: string } | null;
  /** credit_note: the invoice it reduces, and when the refund was sent. */
  against: { number: string; issueDate: string } | null;
  refundedAt: string | null;
}

const COLUMNS =
  "id, kind, number, issue_date, payment_id, refund_id, invoice_id, period_start, period_end, seller, buyer, buyer_gstin, place_of_supply, supply, sac_code, lines, currency, subtotal, tax_rate, cgst, sgst, igst, tax_total, total";

function unexpected(what: string): AppError {
  return new AppError("INTERNAL", { cause: new Error(`subscription invoice: unexpected ${what}`) });
}

/** NOT_FOUND unless the document is the business's and the caller may see its subscription. */
export async function getSubscriptionInvoice(
  client: Client,
  tenantId: string,
  id: string,
): Promise<SubscriptionInvoice> {
  const { data: row, error } = await client
    .from("subscription_invoices")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw toAppErrorFromDatabase(error);
  if (!row) throw new AppError("NOT_FOUND");

  const kind = z.enum(["invoice", "credit_note"]).safeParse(row.kind);
  const supply = z.enum(["intra", "inter"]).safeParse(row.supply);
  const seller = sellerSchema.safeParse(row.seller);
  const buyer = buyerSchema.safeParse(row.buyer);
  const lines = linesSchema.safeParse(row.lines);
  if (!kind.success || !supply.success) throw unexpected("kind or supply");
  if (!seller.success || !buyer.success || !lines.success) throw unexpected("snapshot");

  const [payment, against, refund] = await Promise.all([
    kind.data === "invoice"
      ? client
          .from("subscription_payments")
          .select("paid_at, method, provider_payment_id")
          .eq("tenant_id", tenantId)
          .eq("id", row.payment_id)
          .maybeSingle()
      : null,
    row.invoice_id
      ? client
          .from("subscription_invoices")
          .select("number, issue_date")
          .eq("tenant_id", tenantId)
          .eq("id", row.invoice_id)
          .maybeSingle()
      : null,
    row.refund_id
      ? client
          .from("subscription_refunds")
          .select("processed_at")
          .eq("tenant_id", tenantId)
          .eq("id", row.refund_id)
          .maybeSingle()
      : null,
  ]);
  for (const result of [payment, against, refund]) {
    if (result?.error) throw toAppErrorFromDatabase(result.error);
  }

  return {
    id: row.id,
    kind: kind.data,
    number: row.number,
    issueDate: row.issue_date,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    seller: {
      legalName: seller.data.legal_name,
      gstin: seller.data.gstin,
      address: seller.data.address,
      email: seller.data.email ?? null,
      phone: seller.data.phone ?? null,
    },
    buyer: {
      name: buyer.data.name,
      address: buyer.data.address ?? null,
      email: buyer.data.email ?? null,
      phone: buyer.data.phone ?? null,
    },
    buyerGstin: row.buyer_gstin,
    placeOfSupply: row.place_of_supply,
    supply: supply.data,
    sacCode: row.sac_code,
    lines: lines.data,
    currency: row.currency,
    subtotal: Number(row.subtotal),
    taxRate: Number(row.tax_rate),
    cgst: Number(row.cgst),
    sgst: Number(row.sgst),
    igst: Number(row.igst),
    taxTotal: Number(row.tax_total),
    total: Number(row.total),
    payment: payment?.data
      ? {
          paidAt: payment.data.paid_at,
          method: payment.data.method,
          reference: payment.data.provider_payment_id,
        }
      : null,
    against: against?.data
      ? { number: against.data.number, issueDate: against.data.issue_date }
      : null,
    refundedAt: refund?.data?.processed_at ?? null,
  };
}

export interface SubscriptionInvoicePdf {
  /** "MZ-26-27-00001.pdf" */
  fileName: string;
  pdf: Buffer;
}

export async function renderSubscriptionInvoicePdf(
  client: Client,
  tenantId: string,
  id: string,
): Promise<SubscriptionInvoicePdf> {
  const doc = await getSubscriptionInvoice(client, tenantId, id);
  const pdf = await renderPdf(subscriptionInvoiceDocument(doc));
  return { fileName: invoiceFileName(doc.number), pdf };
}
