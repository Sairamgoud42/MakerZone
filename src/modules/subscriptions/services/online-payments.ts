/**
 * What the subscription page needs to offer paying online (§16.3): whether a
 * payment provider is configured, whether the business already pays through
 * it, and its recent payments (read with the caller's client: RLS,
 * business_admin.subscription.view).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { getPaymentProvider } from "@/services/payments";
import type { Database } from "@/types/database";

import type { OnlinePayments } from "../validations";

type Client = SupabaseClient<Database>;

/** Statuses of a live subscription (expired and closed ones are history). */
const LIVE = ["trialing", "active", "past_due", "grace", "read_only", "suspended"];
/** Paying through the provider already: checkout refuses (plan changes: Task 9.4). */
const PAYING = ["active", "past_due"];
const RECENT_PAYMENTS = 12;

/** Whether businesses can pay online here (Razorpay keys configured). */
export function onlinePaymentsEnabled(): boolean {
  return getPaymentProvider() !== null;
}

export async function getOnlinePayments(client: Client, tenantId: string): Promise<OnlinePayments> {
  const [live, payments] = await Promise.all([
    client
      .from("subscriptions")
      .select("provider, status")
      .eq("tenant_id", tenantId)
      .in("status", LIVE)
      .maybeSingle(),
    client
      .from("subscription_payments")
      .select("id, amount, currency, method, paid_at, period_end")
      .eq("tenant_id", tenantId)
      .order("paid_at", { ascending: false })
      .limit(RECENT_PAYMENTS),
  ]);
  if (live.error) throw toAppErrorFromDatabase(live.error);
  if (payments.error) throw toAppErrorFromDatabase(payments.error);

  return {
    enabled: onlinePaymentsEnabled(),
    payingOnline:
      live.data !== null && live.data.provider !== "manual" && PAYING.includes(live.data.status),
    payments: payments.data.map((p) => ({
      id: p.id,
      amount: Number(p.amount),
      currency: p.currency,
      method: p.method,
      paidAt: p.paid_at,
      paidUntil: p.period_end,
    })),
  };
}
