/**
 * Payments (FR-CORE-07). Recorded by record_payments() (a single payment or
 * a split, never more than the balance, invoice status kept in step) and
 * reversed by reverse_payment(); read through RLS (core.payment.view in the
 * branch). Totals come from payment_summary(), summed in numeric.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  ListPaymentsQuery,
  PaymentMethod,
  PaymentSummaryQuery,
  RecordPaymentsInput,
} from "../payments";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });
const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    payments_method_check: issue("payments", "Choose how it was paid."),
    payments_amount_range: issue("payments", "Enter an amount above 0."),
    payments_reference_length: issue("payments", "Use up to 100 characters for the reference."),
    payments_idempotency_key: issue("idempotencyKey", "This request was already used."),
  },
  codes: {
    "22023": (e) => {
      const message = sentence(e.message);
      const path = /^payment \d+|balance/.test(e.message) ? "payments" : null;
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [issue(path, message)] } } : {}),
        cause: e,
      });
    },
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "You can't take payments for this branch."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ027: (e) =>
      new AppError("CONFLICT", {
        message: `${sentence(e.message)} Cancel the bills or reverse the payments it was used for first.`,
        cause: e,
      }),
  },
};

const paymentError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const num = (value: number | string) => Number(value);

// ── Shapes ─────────────────────────────────────────────────────────────────

export interface Payment {
  id: string;
  invoiceId: string;
  invoiceNumber: string | null;
  branchId: string;
  batchId: string;
  method: PaymentMethod;
  amount: number;
  status: "completed" | "reversed";
  reference: string | null;
  notes: string | null;
  receivedAt: string;
  receivedOn: string;
  reversedAt: string | null;
  reverseReason: string | null;
}

const COLUMNS =
  "id, invoice_id, branch_id, batch_id, method, amount, status, reference, notes, received_at, received_on, reversed_at, reverse_reason, invoices(invoice_number)";

interface Row {
  id: string;
  invoice_id: string;
  branch_id: string;
  batch_id: string;
  method: string;
  amount: number | string;
  status: string;
  reference: string | null;
  notes: string | null;
  received_at: string;
  received_on: string;
  reversed_at: string | null;
  reverse_reason: string | null;
  invoices: { invoice_number: string } | null;
}

function toPayment(r: Row): Payment {
  return {
    id: r.id,
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoices?.invoice_number ?? null,
    branchId: r.branch_id,
    batchId: r.batch_id,
    method: r.method as PaymentMethod,
    amount: num(r.amount),
    status: r.status === "reversed" ? "reversed" : "completed",
    reference: r.reference,
    notes: r.notes,
    receivedAt: r.received_at,
    receivedOn: r.received_on,
    reversedAt: r.reversed_at,
    reverseReason: r.reverse_reason,
  };
}

// ── Reads ──────────────────────────────────────────────────────────────────

/** Today's date (YYYY-MM-DD) in the business's time zone. */
export async function getBusinessToday(client: Client, tenantId: string): Promise<string> {
  const { data, error } = await client
    .from("tenant_settings")
    .select("timezone")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw paymentError(error);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: data?.timezone ?? "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface PaymentPage {
  items: Payment[];
  total: number;
  page: number;
  pageSize: number;
}

/** Newest first, in the branches the caller may see. */
export async function listPayments(
  client: Client,
  tenantId: string,
  query: ListPaymentsQuery,
): Promise<PaymentPage> {
  let request = client
    .from("payments")
    .select(COLUMNS, { count: "exact" })
    .eq("tenant_id", tenantId);
  if (query.invoiceId) request = request.eq("invoice_id", query.invoiceId);
  if (query.branchId) request = request.eq("branch_id", query.branchId);
  if (query.method) request = request.eq("method", query.method);
  if (query.from) request = request.gte("received_on", query.from);
  if (query.to) request = request.lte("received_on", query.to);
  const offset = (query.page - 1) * query.pageSize;
  const { data, error, count } = await request
    .order("received_at", { ascending: false })
    .range(offset, offset + query.pageSize - 1);
  if (error) throw paymentError(error);
  return {
    items: ((data ?? []) as unknown as Row[]).map(toPayment),
    total: count ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Every payment of one invoice, oldest first. */
export async function listInvoicePayments(
  client: Client,
  tenantId: string,
  invoiceId: string,
): Promise<Payment[]> {
  const { data, error } = await client
    .from("payments")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("invoice_id", invoiceId)
    .order("received_at")
    .order("id");
  if (error) throw paymentError(error);
  return ((data ?? []) as unknown as Row[]).map(toPayment);
}

const summarySchema = z.object({
  methods: z.array(
    z.object({
      method: z.string(),
      count: z.number(),
      total: z.union([z.number(), z.string()]).transform(Number),
    }),
  ),
  count: z.number(),
  total: z.union([z.number(), z.string()]).transform(Number),
});

export interface PaymentSummary {
  methods: { method: PaymentMethod; count: number; total: number }[];
  count: number;
  total: number;
}

export async function getPaymentSummary(
  client: Client,
  tenantId: string,
  query: PaymentSummaryQuery,
): Promise<PaymentSummary> {
  const { data, error } = await client.rpc("payment_summary", {
    p_tenant_id: tenantId,
    p_from: query.from,
    p_to: query.to,
    p_branch_id: query.branchId,
  });
  if (error) throw paymentError(error);
  const parsed = summarySchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("payment_summary returned an unexpected shape"),
    });
  }
  return {
    methods: parsed.data.methods.map((m) => ({ ...m, method: m.method as PaymentMethod })),
    count: parsed.data.count,
    total: parsed.data.total,
  };
}

// ── Writes ─────────────────────────────────────────────────────────────────

export interface PaymentsRecorded {
  batchId: string;
  paymentIds: string[];
  amountPaid: number;
  balance: number;
  status: "partially_paid" | "paid";
}

const recordedSchema = z.object({
  batch_id: z.string(),
  payment_ids: z.array(z.string()),
  amount_paid: z.union([z.number(), z.string()]).transform(Number),
  balance: z.union([z.number(), z.string()]).transform(Number),
  status: z.enum(["partially_paid", "paid"]),
});

export async function recordPayments(
  client: Client,
  invoiceId: string,
  input: RecordPaymentsInput,
): Promise<PaymentsRecorded> {
  const { data, error } = await client.rpc("record_payments", {
    p_invoice_id: invoiceId,
    p_payments: input.payments.map((p) =>
      Object.fromEntries(
        Object.entries({
          method: p.method,
          customer_membership_id: p.customerMembershipId,
          amount: p.amount,
          reference: p.reference,
          notes: p.notes,
        }).filter(([, v]) => v !== undefined),
      ),
    ) as Json,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) throw paymentError(error);
  const parsed = recordedSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("record_payments returned an unexpected shape"),
    });
  }
  return {
    batchId: parsed.data.batch_id,
    paymentIds: parsed.data.payment_ids,
    amountPaid: parsed.data.amount_paid,
    balance: parsed.data.balance,
    status: parsed.data.status,
  };
}

export async function reversePayment(
  client: Client,
  paymentId: string,
  reason: string,
): Promise<void> {
  const { error } = await client.rpc("reverse_payment", {
    p_payment_id: paymentId,
    p_reason: reason,
  });
  if (error) throw paymentError(error);
}

/** The payment, if visible in the active business (NOT_FOUND otherwise). */
export async function getPayment(client: Client, tenantId: string, id: string): Promise<Payment> {
  const { data, error } = await client
    .from("payments")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw paymentError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Payment not found." });
  return toPayment(data as unknown as Row);
}
