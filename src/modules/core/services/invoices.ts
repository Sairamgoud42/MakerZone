/**
 * Invoices (FR-CORE-06). Created by create_invoice() (one transaction: lines
 * resolved, GST engine, gap-free number) and cancelled by cancel_invoice();
 * read through RLS (core.invoice.view in the invoice's branch). Amounts come
 * back from numeric and are only displayed here.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  CreateInvoiceInput,
  InvoiceLineInput,
  InvoiceStatus,
  ListInvoicesQuery,
} from "../invoices";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });
const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    invoices_buyer_gstin_format: issue("buyerGstin", "Enter a valid 15-character GSTIN."),
    invoices_bill_to_shape: issue("billTo", "Check the buyer's details."),
    invoices_notes_length: issue("notes", "Use up to 1000 characters."),
    invoice_items_description_length: issue("lines", "Describe each item in up to 200 characters."),
    invoice_items_hsn_sac_format: issue("lines", "Use 4–8 digit HSN / SAC codes."),
    invoices_idempotency_key: issue("idempotencyKey", "This request was already used."),
  },
  codes: {
    "22023": (e) => {
      const message = sentence(e.message);
      const path = /^line \d+/.test(e.message)
        ? "lines"
        : /customer/.test(e.message)
          ? "customerId"
          : /branch/.test(e.message)
            ? "branchId"
            : /place of supply/.test(e.message)
              ? "placeOfSupply"
              : null;
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [issue(path, message)] } } : {}),
        cause: e,
      });
    },
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message) ? "You can't bill at this branch." : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ020: (e) =>
      new AppError("CONFLICT", {
        message: "Payments were received for this invoice. Refund them before cancelling.",
        cause: e,
      }),
    MZ021: (e) => discountApprovalError(e),
    MZ027: (e) =>
      new AppError("CONFLICT", {
        message: `${sentence(e.message)} Cancel the bills or reverse the payments it was used for first.`,
        cause: e,
      }),
  },
};

const approvalDetail = z.object({
  reason: z.enum(["needs_approval", "invalid_code", "code_limit"]),
  percent: z.number(),
  limit: z.number(),
});

/**
 * 403 explaining what the discount needs; details.approval { reason,
 * percent, limit } lets the billing screen ask for an approval code.
 */
function discountApprovalError(e: Parameters<typeof toAppErrorFromDatabase>[0]): AppError {
  let detail: z.infer<typeof approvalDetail> | null = null;
  try {
    const parsed = approvalDetail.safeParse(JSON.parse(e.details ?? ""));
    if (parsed.success) detail = parsed.data;
  } catch {
    // Not JSON: the generic message below.
  }
  const message = !detail
    ? "This discount needs approval."
    : detail.reason === "invalid_code"
      ? "That approval code is wrong, used or expired."
      : detail.reason === "code_limit"
        ? `That approval code covers discounts up to ${detail.limit}%; this bill is ${detail.percent}% off.`
        : `Discounts above ${detail.limit}% need a manager's approval (this bill is ${detail.percent}% off). Enter an approval code.`;
  return new AppError("FORBIDDEN", {
    message,
    details: {
      issues: [issue("discountApprovalCode", message)],
      ...(detail ? { approval: detail } : {}),
    },
    cause: e,
  });
}

/** Database errors of the invoice functions → AppError (also for invoices made elsewhere). */
export const invoiceError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const num = (value: number | string | null) => (value === null ? 0 : Number(value));

// ── Shapes ─────────────────────────────────────────────────────────────────

export interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  branchId: string;
  customerId: string | null;
  billToName: string | null;
  docType: "tax_invoice" | "bill_of_supply";
  grandTotal: number;
  amountPaid: number;
  status: InvoiceStatus;
  currency: string;
}

export interface InvoiceLine {
  position: number;
  itemType: "service" | "custom" | "membership";
  itemId: string | null;
  description: string;
  hsnSac: string | null;
  staffId: string | null;
  qty: number;
  unitPrice: number;
  gross: number;
  discount: number;
  taxableValue: number;
  taxRate: number;
  cessRate: number;
  priceIncludesTax: boolean;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  lineTotal: number;
}

export interface InvoiceParty {
  name?: string;
  phone?: string;
  email?: string;
  address?: Record<string, string>;
}

export interface InvoiceSeller extends InvoiceParty {
  legalName?: string;
  displayName?: string;
  pan?: string;
  branchName?: string;
  gstin?: string;
  stateCode?: string;
}

export interface Invoice extends InvoiceSummary {
  financialYear: string;
  issuedAt: string;
  supply: "intra" | "inter" | null;
  placeOfSupply: string | null;
  buyerGstin: string | null;
  /** The buyer's patient number, for a clinic's patient (Task 11.4). */
  patientNumber: string | null;
  billTo: InvoiceParty;
  seller: InvoiceSeller;
  taxRounding: "line" | "invoice";
  subtotal: number;
  discountTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  cessTotal: number;
  taxTotal: number;
  roundOff: number;
  /** The bill-level part of discountTotal. */
  invoiceDiscount: number;
  /** discountTotal as a percentage of the value before discounts. */
  discountPercent: number;
  /** Someone with core.discount.approve approved it (above the limit). */
  discountApproved: boolean;
  notes: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  lines: InvoiceLine[];
}

const SUMMARY_COLUMNS =
  "id, invoice_number, invoice_date, branch_id, customer_id, bill_to, doc_type, grand_total, amount_paid, status, currency";

type SummaryRow = Pick<
  Database["public"]["Tables"]["invoices"]["Row"],
  | "id"
  | "invoice_number"
  | "invoice_date"
  | "branch_id"
  | "customer_id"
  | "bill_to"
  | "doc_type"
  | "grand_total"
  | "amount_paid"
  | "status"
  | "currency"
>;

function toSummary(r: SummaryRow): InvoiceSummary {
  const billTo = (r.bill_to ?? {}) as InvoiceParty;
  return {
    id: r.id,
    invoiceNumber: r.invoice_number,
    invoiceDate: r.invoice_date,
    branchId: r.branch_id,
    customerId: r.customer_id,
    billToName: billTo.name ?? null,
    docType: r.doc_type as InvoiceSummary["docType"],
    grandTotal: num(r.grand_total),
    amountPaid: num(r.amount_paid),
    status: r.status as InvoiceStatus,
    currency: r.currency,
  };
}

// ── Reads ──────────────────────────────────────────────────────────────────

export interface InvoicePage {
  items: InvoiceSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** Newest first, within the branches the caller may see. */
export async function listInvoices(
  client: Client,
  tenantId: string,
  query: ListInvoicesQuery,
): Promise<InvoicePage> {
  let request = client
    .from("invoices")
    .select(SUMMARY_COLUMNS, { count: "exact" })
    .eq("tenant_id", tenantId);
  if (query.branchId) request = request.eq("branch_id", query.branchId);
  if (query.status) request = request.eq("status", query.status);
  if (query.customerId) request = request.eq("customer_id", query.customerId);
  if (query.from) request = request.gte("invoice_date", query.from);
  if (query.to) request = request.lte("invoice_date", query.to);
  if (query.q) {
    request = request.ilike("invoice_number", `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  const offset = (query.page - 1) * query.pageSize;
  const { data, error, count } = await request
    .order("invoice_date", { ascending: false })
    .order("issued_at", { ascending: false })
    .range(offset, offset + query.pageSize - 1);
  if (error) throw invoiceError(error);
  return {
    items: (data ?? []).map(toSummary),
    total: count ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** NOT_FOUND for a missing invoice or one outside the caller's branches. */
export async function getInvoice(client: Client, tenantId: string, id: string): Promise<Invoice> {
  const { data, error } = await client
    .from("invoices")
    .select(
      "*, invoice_items(position, item_type, item_id, description, hsn_sac, staff_id, qty, unit_price, gross, discount, taxable_value, tax_rate, cess_rate, price_includes_tax, cgst, sgst, igst, cess, line_total)",
    )
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw invoiceError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Invoice not found." });

  const seller = (data.seller ?? {}) as Record<string, unknown>;
  const items = [...(data.invoice_items ?? [])].sort((a, b) => a.position - b.position);
  return {
    ...toSummary(data),
    financialYear: data.financial_year,
    issuedAt: data.issued_at,
    supply: data.supply as Invoice["supply"],
    placeOfSupply: data.place_of_supply,
    buyerGstin: data.buyer_gstin,
    patientNumber: data.patient_number,
    billTo: (data.bill_to ?? {}) as InvoiceParty,
    seller: {
      legalName: seller.legal_name as string | undefined,
      displayName: seller.display_name as string | undefined,
      pan: seller.pan as string | undefined,
      branchName: seller.branch_name as string | undefined,
      gstin: seller.gstin as string | undefined,
      stateCode: seller.state_code as string | undefined,
      phone: seller.phone as string | undefined,
      email: seller.email as string | undefined,
      address: seller.address as Record<string, string> | undefined,
    },
    taxRounding: data.tax_rounding === "invoice" ? "invoice" : "line",
    subtotal: num(data.subtotal),
    discountTotal: num(data.discount_total),
    cgstTotal: num(data.cgst_total),
    sgstTotal: num(data.sgst_total),
    igstTotal: num(data.igst_total),
    cessTotal: num(data.cess_total),
    taxTotal: num(data.tax_total),
    roundOff: num(data.round_off),
    invoiceDiscount: num(data.invoice_discount),
    discountPercent: num(data.discount_percent),
    discountApproved: data.discount_approved_by !== null,
    notes: data.notes,
    cancelledAt: data.cancelled_at,
    cancelReason: data.cancel_reason,
    lines: items.map((l) => ({
      position: l.position,
      itemType: l.item_type as InvoiceLine["itemType"],
      itemId: l.item_id,
      description: l.description,
      hsnSac: l.hsn_sac,
      staffId: l.staff_id,
      qty: num(l.qty),
      unitPrice: num(l.unit_price),
      gross: num(l.gross),
      discount: num(l.discount),
      taxableValue: num(l.taxable_value),
      taxRate: num(l.tax_rate),
      cessRate: num(l.cess_rate),
      priceIncludesTax: l.price_includes_tax,
      cgst: num(l.cgst),
      sgst: num(l.sgst),
      igst: num(l.igst),
      cess: num(l.cess),
      lineTotal: num(l.line_total),
    })),
  };
}

// ── Writes ─────────────────────────────────────────────────────────────────

/** Undefined keys are left out; null is kept. */
function defined(map: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined));
}

const toLine = (l: InvoiceLineInput) =>
  defined({
    service_id: l.serviceId ?? undefined,
    package_id: l.packageId ?? undefined,
    staff_ids: l.staffIds,
    membership_id: l.membershipId ?? undefined,
    customer_membership_id: l.customerMembershipId ?? undefined,
    description: l.description,
    qty: l.qty,
    unit_price: l.unitPrice,
    discount: l.discount,
    discount_percent: l.discountPercent,
    tax_rate_id: l.taxRateId,
    price_includes_tax: l.priceIncludesTax,
    hsn_sac: l.hsnSac,
    staff_id: l.staffId ?? undefined,
  });

/** Returns the invoice id (the existing one for a repeated idempotency key). */
export async function createInvoice(
  client: Client,
  tenantId: string,
  input: CreateInvoiceInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_invoice", {
    p_tenant_id: tenantId,
    p_data: defined({
      branch_id: input.branchId,
      customer_id: input.customerId ?? undefined,
      bill_to: input.billTo && defined(input.billTo),
      buyer_gstin: input.buyerGstin,
      place_of_supply: input.placeOfSupply,
      notes: input.notes,
      idempotency_key: input.idempotencyKey,
      discount: input.discount,
      discount_approval_code: input.discountApprovalCode,
      lines: input.lines.map(toLine),
    }) as Json,
  });
  if (error) throw invoiceError(error);
  return data;
}

export async function cancelInvoice(
  client: Client,
  invoiceId: string,
  reason: string,
): Promise<void> {
  const { error } = await client.rpc("cancel_invoice", {
    p_invoice_id: invoiceId,
    p_reason: reason,
  });
  if (error) throw invoiceError(error);
}
