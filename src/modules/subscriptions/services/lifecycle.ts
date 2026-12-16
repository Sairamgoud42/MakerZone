/**
 * The subscription lifecycle (§16.2) beyond payments: what Razorpay says when
 * a renewal fails or a subscription ends there, and the scheduled job that
 * moves subscriptions on when their dates pass.
 *
 *   subscription.pending    a renewal charge failed, Razorpay retries     active → past_due
 *   subscription.halted     the retries are used up                       → grace
 *   subscription.cancelled  ended at Razorpay (bank, UPI app, or us)      cancel at the period end
 *   subscription.completed  every cycle charged                           cancel at the period end
 *
 * apply_subscription_event and run_subscription_lifecycle hold the rules; both
 * are idempotent, so a webhook delivered twice or two overlapping job runs
 * change nothing more.
 */
import "server-only";

import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { ProviderName } from "@/services/payments";

import type { WebhookHandler } from "./webhooks";

/** Razorpay's subscription events this module acts on, by the name the database uses. */
export const SUBSCRIPTION_EVENTS = {
  "subscription.pending": "pending",
  "subscription.halted": "halted",
  "subscription.cancelled": "cancelled",
  "subscription.completed": "completed",
} as const;
export type SubscriptionEvent = (typeof SUBSCRIPTION_EVENTS)[keyof typeof SUBSCRIPTION_EVENTS];

const appliedEventSchema = z.object({
  status: z.enum(["applied", "ignored", "stale", "unknown"]),
  tenant_id: z.string().optional(),
  subscription_id: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});
export type AppliedEvent = z.infer<typeof appliedEventSchema>;

/**
 * Applies a subscription event. occurredAt is when the provider sent it: a
 * payment recorded after that makes a failure event out of date ("stale").
 */
export async function applySubscriptionEvent(
  provider: ProviderName,
  providerSubscriptionId: string,
  event: SubscriptionEvent,
  occurredAt: Date,
): Promise<AppliedEvent> {
  const { data, error } = await getSupabaseAdminClient().rpc("apply_subscription_event", {
    p_provider: provider,
    p_provider_subscription_id: providerSubscriptionId,
    p_event: event,
    p_event_at: occurredAt.toISOString(),
  });
  if (error) throw toAppErrorFromDatabase(error);
  return appliedEventSchema.parse(data);
}

/**
 * subscription.pending, halted, cancelled and completed. Ignored when the
 * subscription isn't one we know (a replaced or abandoned one, or another
 * product on the same Razorpay account) or the event changes nothing.
 */
export function subscriptionEventHandler(): WebhookHandler {
  return async (event) => {
    const kind = SUBSCRIPTION_EVENTS[event.type as keyof typeof SUBSCRIPTION_EVENTS];
    if (!kind || !event.subscription) {
      logger.warn("subscription event without a subscription", {
        event_id: event.id,
        event_type: event.type,
      });
      return "ignored";
    }

    const applied = await applySubscriptionEvent(
      "razorpay",
      event.subscription.id,
      kind,
      event.createdAt,
    );
    const fields = {
      event_id: event.id,
      event_type: event.type,
      provider_subscription_id: event.subscription.id,
      tenant_id: applied.tenant_id ?? null,
      from: applied.from ?? null,
      to: applied.to ?? null,
    };
    if (applied.status === "applied") {
      logger.info("subscription event applied", fields);
      return;
    }
    logger.info(
      applied.status === "stale"
        ? "subscription event older than the last payment"
        : applied.status === "unknown"
          ? "subscription event for an unknown subscription"
          : "subscription event changes nothing",
      fields,
    );
    return "ignored";
  };
}

const lifecycleRunSchema = z.object({ moved: z.number(), reminded: z.number() });
export type LifecycleRun = z.infer<typeof lifecycleRunSchema>;

/**
 * The scheduled job: ends trials and cancelled periods, moves unpaid
 * subscriptions through past due, grace, read-only and suspended, and sends
 * the trial and renewal reminders. Safe to run as often as wanted.
 */
export async function runSubscriptionLifecycle(now?: Date): Promise<LifecycleRun> {
  const { data, error } = await getSupabaseAdminClient().rpc(
    "run_subscription_lifecycle",
    now ? { p_now: now.toISOString() } : {},
  );
  if (error) throw toAppErrorFromDatabase(error);
  const run = lifecycleRunSchema.parse(data);
  logger.info("subscription lifecycle run", run);
  return run;
}
