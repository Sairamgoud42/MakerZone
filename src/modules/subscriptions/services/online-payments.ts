/**
 * What the subscription page needs to offer paying online (§16.3): whether a
 * payment provider is configured, whether the business already pays through
 * it, a plan change waiting for the period end, and its recent payments and
 * refunds (read with the caller's client: RLS, business_admin.subscription.view).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { BILLING_CYCLES } from "@/modules/saas";
import { getPaymentProvider } from "@/services/payments";
import type { Database } from "@/types/database";

import type { OnlinePayments, ScheduledChange, SubscriptionRefund } from "../validations";

type Client = SupabaseClient<Database>;

/** Statuses of a live subscription (expired and closed ones are history). */
const LIVE = ["trialing", "active", "past_due", "grace", "read_only", "suspended"];
const RECENT_PAYMENTS = 12;
const REFUND_STATUSES = ["pending", "processing", "processed", "failed"] as const;

/** Whether businesses can pay online here (Razorpay keys configured). */
export function onlinePaymentsEnabled(): boolean {
  return getPaymentProvider() !== null;
}

/** The plan line of a checkout's priced lines. */
const planLine = z
  .array(z.object({ type: z.string(), name: z.string() }).loose())
  .transform((lines) => lines.find((line) => line.type === "plan")?.name ?? null);

function toScheduled(
  row: {
    lines: unknown;
    billing_cycle: string;
    starts_at: string | null;
    total: number;
    currency: string;
  } | null,
): ScheduledChange | null {
  if (!row?.starts_at) return null;
  const cycle = z.enum(BILLING_CYCLES).safeParse(row.billing_cycle);
  const planName = planLine.safeParse(row.lines);
  if (!cycle.success || !planName.success || !planName.data) return null;
  return {
    planName: planName.data,
    billingCycle: cycle.data,
    startsAt: row.starts_at,
    total: Number(row.total),
    currency: row.currency,
  };
}

export async function getOnlinePayments(client: Client, tenantId: string): Promise<OnlinePayments> {
  const [live, scheduled, payments, refunds] = await Promise.all([
    client
      .from("subscriptions")
      .select("provider, status, cancel_at_period_end")
      .eq("tenant_id", tenantId)
      .in("status", LIVE)
      .maybeSingle(),
    // Authorised and waiting for its start (confirm_scheduled_change).
    client
      .from("subscription_changes")
      .select("lines, billing_cycle, starts_at, total, currency")
      .eq("tenant_id", tenantId)
      .eq("kind", "scheduled")
      .eq("status", "pending")
      .not("authorized_at", "is", null)
      .order("authorized_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from("subscription_payments")
      .select("id, amount, currency, method, paid_at, period_end")
      .eq("tenant_id", tenantId)
      .order("paid_at", { ascending: false })
      .limit(RECENT_PAYMENTS),
    client
      .from("subscription_refunds")
      .select("id, amount, currency, status, created_at, processed_at")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(RECENT_PAYMENTS),
  ]);
  if (live.error) throw toAppErrorFromDatabase(live.error);
  if (scheduled.error) throw toAppErrorFromDatabase(scheduled.error);
  if (payments.error) throw toAppErrorFromDatabase(payments.error);
  if (refunds.error) throw toAppErrorFromDatabase(refunds.error);

  const sub = live.data;
  return {
    enabled: onlinePaymentsEnabled(),
    // Renewing through the provider: a plan chosen now changes it (Task 9.4).
    // Past due or cancelled there, paying again replaces that subscription.
    payingOnline:
      sub !== null &&
      sub.provider !== "manual" &&
      sub.status === "active" &&
      !sub.cancel_at_period_end,
    provider: sub?.provider ?? null,
    scheduledChange: toScheduled(scheduled.data),
    payments: payments.data.map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      currency: p.currency,
      method: p.method,
      paidAt: p.paid_at,
      paidUntil: p.period_end,
    })),
    refunds: refunds.data.flatMap((r): SubscriptionRefund[] => {
      const status = z.enum(REFUND_STATUSES).safeParse(r.status);
      if (!status.success) return [];
      return [
        {
          id: r.id,
          amount: Number(r.amount),
          currency: r.currency,
          status: status.data,
          createdAt: r.created_at,
          processedAt: r.processed_at,
        },
      ];
    }),
  };
}
