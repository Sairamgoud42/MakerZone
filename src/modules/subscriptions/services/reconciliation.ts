/**
 * Reconciliation with the payment provider (§16.3, Task 9.6). Webhooks can be
 * missed (an outage longer than Razorpay's 24 hours of retries, a webhook URL
 * or secret set wrong), so the hourly job also asks the provider about the
 * subscriptions that matter: about once a day each, and recent checkouts every
 * hour (provider_subscriptions_to_check). What a missed webhook would have
 * done is done through the same idempotent functions:
 *
 *   paid charges not recorded     apply_subscription_payment, oldest first, each
 *                                 for the cycle it paid; then what follows a payment
 *   a scheduled change authorised confirm_scheduled_change
 *   pending · halted · cancelled · completed at the provider (a live subscription)
 *                                 apply_subscription_event
 *
 * A missed payment is logged as an error, as someone should find out why its
 * webhook didn't arrive; the other missed events as warnings.
 */
import "server-only";

import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import {
  getPaymentProvider,
  type PaymentProvider,
  type ProviderSubscription,
} from "@/services/payments";

import { SUBSCRIPTION_EVENTS, applySubscriptionEvent, type SubscriptionEvent } from "./lifecycle";
import { confirmScheduledChange } from "./plan-changes";
import { afterSubscriptionPayment, applySubscriptionPayment } from "./subscription-payments";

const candidateSchema = z.object({
  provider_subscription_id: z.string(),
  tenant_id: z.string(),
  /** A live subscription's provider subscription… */
  subscription_id: z.string().nullable(),
  /** …or a checkout's. */
  change_id: z.string().nullable(),
  change_kind: z.string().nullable(),
  /** A scheduled change the owner authorised. */
  authorized: z.boolean(),
  /** Its payments recorded so far. */
  recorded: z.number(),
});
type Candidate = z.infer<typeof candidateSchema>;
const toCheckSchema = z.object({ candidates: z.array(candidateSchema), more: z.boolean() });

/** The provider's subscription statuses that are events here, by the same names. */
const STATUS_EVENTS = new Set<string>(Object.values(SUBSCRIPTION_EVENTS));

/** Subscriptions checked per run: hourly, 600 a day. */
export const RECONCILE_LIMIT = 25;
/** Businesses checked at the same time. */
const WIDTH = 4;

export interface ReconciliationRun {
  checked: number;
  /** Payments the webhooks missed, now recorded. */
  payments: number;
  /** Scheduled changes whose authorisation was missed, now confirmed. */
  confirmed: number;
  /** Status changes at the provider that were missed, now applied. */
  events: number;
  /** Checks that failed: tried again in about 2 hours. */
  failed: number;
  /** More were due than one run checks (the next runs carry on). */
  more: boolean;
}

interface Outcome {
  payments: number;
  confirmed: number;
  events: number;
  failed: boolean;
}

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * Checks the provider subscriptions due a check, at most `limit`. Nothing
 * without a payment provider. Safe to run often and twice at once: everything
 * it applies is applied once.
 */
export async function reconcileSubscriptions(
  provider: PaymentProvider | null = getPaymentProvider(),
  limit = RECONCILE_LIMIT,
): Promise<ReconciliationRun> {
  const run: ReconciliationRun = {
    checked: 0,
    payments: 0,
    confirmed: 0,
    events: 0,
    failed: 0,
    more: false,
  };
  if (!provider) return run;

  const { data, error } = await getSupabaseAdminClient().rpc("provider_subscriptions_to_check", {
    p_provider: provider.name,
    p_limit: limit,
  });
  if (error) throw toAppErrorFromDatabase(error);
  const { candidates, more } = toCheckSchema.parse(data);
  run.more = more;

  // A business's subscriptions one after another, its live one first, so its
  // payments apply in the order they were made; businesses side by side.
  const byTenant = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    byTenant.set(candidate.tenant_id, [...(byTenant.get(candidate.tenant_id) ?? []), candidate]);
  }
  const groups = [...byTenant.values()].map((group) =>
    group.sort((a, b) => Number(a.subscription_id === null) - Number(b.subscription_id === null)),
  );
  await eachAtOnce(groups, WIDTH, async (group) => {
    for (const candidate of group) {
      const outcome = await check(provider, candidate);
      run.checked += 1;
      run.payments += outcome.payments;
      run.confirmed += outcome.confirmed;
      run.events += outcome.events;
      if (outcome.failed) run.failed += 1;
    }
  });

  if (run.checked > 0) logger.info("subscription reconciliation run", { ...run });
  return run;
}

/** Asks the provider about one subscription and applies what was missed. Never throws. */
async function check(provider: PaymentProvider, candidate: Candidate): Promise<Outcome> {
  const outcome: Outcome = { payments: 0, confirmed: 0, events: 0, failed: false };
  const fields = {
    tenant_id: candidate.tenant_id,
    provider_subscription_id: candidate.provider_subscription_id,
  };
  // Taken before asking: a payment made after it makes a failure the provider
  // reports here out of date (apply_subscription_event's "stale").
  const askedAt = new Date();
  let subscription: ProviderSubscription | undefined;
  let failure: string | undefined;
  try {
    subscription = await provider.fetchSubscription(candidate.provider_subscription_id);
    if (subscription.paidCount > candidate.recorded) {
      outcome.payments = await applyMissedCharges(provider, subscription, fields);
    }

    if (
      candidate.change_kind === "scheduled" &&
      !candidate.authorized &&
      subscription.status === "authenticated"
    ) {
      const confirmed = await confirmScheduledChange(provider, subscription.id);
      if (confirmed.status === "confirmed" && confirmed.first) {
        outcome.confirmed = 1;
        logger.warn("missed scheduled change authorisation confirmed", {
          ...fields,
          change_id: candidate.change_id,
        });
      }
    }

    if (candidate.subscription_id && STATUS_EVENTS.has(subscription.status)) {
      const applied = await applySubscriptionEvent(
        provider.name,
        subscription.id,
        subscription.status as SubscriptionEvent,
        askedAt,
      );
      if (applied.status === "applied") {
        outcome.events = 1;
        logger.warn("missed subscription event applied", {
          ...fields,
          event: subscription.status,
          from: applied.from ?? null,
          to: applied.to ?? null,
        });
      }
    }
  } catch (cause) {
    failure = message(cause);
    outcome.failed = true;
    logger.warn("subscription not reconciled", { ...fields, error: failure });
  }

  const { error } = await getSupabaseAdminClient().rpc("record_provider_subscription_check", {
    p_provider: provider.name,
    p_provider_subscription_id: candidate.provider_subscription_id,
    ...(subscription
      ? { p_status: subscription.status, p_paid_count: subscription.paidCount }
      : {}),
    ...(failure === undefined ? {} : { p_error: failure }),
  });
  // Unrecorded, it is simply checked again at the next run.
  if (error) logger.warn("subscription check not recorded", { ...fields, error: error.message });
  return outcome;
}

/**
 * Records the subscription's paid charges that aren't yet, oldest first, each
 * for the cycle it paid (the subscription's current one if the provider's
 * invoice doesn't say). Returns how many it recorded.
 */
async function applyMissedCharges(
  provider: PaymentProvider,
  subscription: ProviderSubscription,
  fields: { tenant_id: string; provider_subscription_id: string },
): Promise<number> {
  const charges = await provider.listCharges(subscription.id);
  if (charges.length === 0) return 0;

  const { data, error } = await getSupabaseAdminClient()
    .from("subscription_payments")
    .select("provider_payment_id")
    .eq("tenant_id", fields.tenant_id)
    .eq("provider", provider.name)
    .eq("provider_subscription_id", subscription.id);
  if (error) throw toAppErrorFromDatabase(error);
  const recorded = new Set(data.map((row) => row.provider_payment_id));

  let applied = 0;
  for (const charge of charges) {
    if (recorded.has(charge.paymentId)) continue;
    const payment = await provider.fetchPayment(charge.paymentId);
    const paymentFields = { ...fields, provider_payment_id: payment.id };
    if (payment.status !== "captured") {
      // Refunded in full at the provider, for one: nothing to give the business.
      logger.warn("missed subscription payment not captured", {
        ...paymentFields,
        payment_status: payment.status,
      });
      continue;
    }

    const period = charge.periodEnd
      ? { currentStart: charge.periodStart, currentEnd: charge.periodEnd }
      : {};
    const result = await applySubscriptionPayment(
      provider.name,
      { ...subscription, ...period },
      payment,
    );
    if (result.status === "duplicate" || result.status === "unknown") continue;
    applied += 1;
    logger.error("missed subscription payment applied", {
      ...paymentFields,
      status: result.status,
      kind: result.kind ?? null,
      change_kind: result.change_kind ?? null,
    });
    await afterSubscriptionPayment(provider, result, paymentFields);
  }
  return applied;
}

/** Runs `fn` on every item, at most `width` at a time. `fn` must not throw. */
async function eachAtOnce<T>(
  items: readonly T[],
  width: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
}
