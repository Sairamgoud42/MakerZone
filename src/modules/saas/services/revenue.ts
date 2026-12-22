/**
 * Super Admin payments and revenue (Task 9.9: FR-SA-08 payment history,
 * FR-SA-09 revenue analytics), from admin_list_payments() (platform admins)
 * and admin_revenue() (Super Admins). The definitions (paying, MRR, churn,
 * failed payments, the months) are in migration 20261223090000_admin_revenue.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { ListPaymentsQuery, RevenueQuery } from "../validations";

type Client = SupabaseClient<Database>;

const ERRORS: DatabaseErrorOptions = {
  codes: { MZ011: (e) => new AppError("VALIDATION_FAILED", { message: e.message }) },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", { cause: new Error(`${fn} returned an unexpected shape`) });
  }
  return parsed.data;
}

const count = z.number().int().nonnegative();
// numeric arrives as a JSON number (or a string from some drivers); rupees.
const money = z.coerce.number();

// ── Payments ────────────────────────────────────────────────────────────────
const paymentsSchema = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        paid_at: z.string(),
        amount: money,
        currency: z.string(),
        method: z.string().nullable(),
        provider: z.string(),
        provider_payment_id: z.string(),
        period_start: z.string().nullable(),
        period_end: z.string().nullable(),
        business: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
        kind: z.string().nullable(),
        plan_name: z.string().nullable(),
        billing_cycle: z.string().nullable(),
        invoice: z.object({ id: z.string(), number: z.string() }).nullable(),
        refunds: z.array(
          z.object({
            id: z.string(),
            amount: money,
            status: z.string(),
            credit_note: z.string().nullable(),
          }),
        ),
      }),
    ),
    next_cursor: z.string().nullable(),
    summary: z.object({ payments: count, collected: money, refunded: money }),
  })
  .transform((page) => ({
    data: page.data.map((p) => ({
      id: p.id,
      paidAt: p.paid_at,
      amount: p.amount,
      currency: p.currency,
      method: p.method,
      provider: p.provider,
      providerPaymentId: p.provider_payment_id,
      periodStart: p.period_start,
      periodEnd: p.period_end,
      business: p.business,
      /** subscribe, upgrade or scheduled: the checkout it paid for; renewal otherwise. */
      kind: p.kind,
      planName: p.plan_name,
      billingCycle: p.billing_cycle,
      invoice: p.invoice,
      refunds: p.refunds.map((r) => ({
        id: r.id,
        amount: r.amount,
        status: r.status,
        creditNote: r.credit_note,
      })),
    })),
    nextCursor: page.next_cursor,
    /** Every payment the filters match, not just this page. */
    summary: page.summary,
  }));
export type AdminPaymentPage = z.infer<typeof paymentsSchema>;
export type AdminPayment = AdminPaymentPage["data"][number];

export async function listPayments(
  client: Client,
  query: ListPaymentsQuery,
): Promise<AdminPaymentPage> {
  const { data, error } = await client.rpc("admin_list_payments", {
    p_search: query.search,
    p_from: query.from,
    p_to: query.to,
    p_limit: query.limit,
    p_cursor: query.cursor,
  });
  if (error) throw dbError(error);
  return parse(paymentsSchema, data, "admin_list_payments");
}

// ── Revenue ─────────────────────────────────────────────────────────────────
const cycleSchema = z.object({ paying: count, mrr: money });

const revenueSchema = z
  .object({
    generated_at: z.string(),
    currency: z.string(),
    mrr: money,
    arr: money,
    paying: count,
    arpu: money.nullable(),
    churn: z.object({
      churned_30d: count,
      lost_mrr_30d: money,
      rate_30d: money.nullable(),
    }),
    failed_payments_30d: count,
    plans: z.array(z.object({ key: z.string(), name: z.string(), paying: count, mrr: money })),
    cycles: z.object({ monthly: cycleSchema, yearly: cycleSchema }),
    months: z.array(
      z.object({
        month: z.string(),
        payments: count,
        collected: money,
        refunded: money,
        revenue: money,
        gst: money,
        new_paying: count,
        churned: count,
      }),
    ),
  })
  .transform((r) => ({
    generatedAt: r.generated_at,
    currency: r.currency,
    mrr: r.mrr,
    arr: r.arr,
    paying: r.paying,
    /** null without paying businesses. */
    arpu: r.arpu,
    churn: {
      churned30d: r.churn.churned_30d,
      lostMrr30d: r.churn.lost_mrr_30d,
      /** 0–1; null when nobody paid in the last 30 days. */
      rate30d: r.churn.rate_30d,
    },
    failedPayments30d: r.failed_payments_30d,
    plans: r.plans,
    cycles: r.cycles,
    /** Oldest first, "YYYY-MM" in India time. */
    months: r.months.map((m) => ({
      month: m.month,
      payments: m.payments,
      collected: m.collected,
      refunded: m.refunded,
      revenue: m.revenue,
      gst: m.gst,
      newPaying: m.new_paying,
      churned: m.churned,
    })),
  }));
export type AdminRevenue = z.infer<typeof revenueSchema>;

export async function getRevenue(client: Client, query: RevenueQuery): Promise<AdminRevenue> {
  const { data, error } = await client.rpc("admin_revenue", { p_months: query.months });
  if (error) throw dbError(error);
  return parse(revenueSchema, data, "admin_revenue");
}
