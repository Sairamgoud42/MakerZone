/**
 * Changing plan and cancelling (§16.3, Task 9.4). The database decides and
 * records (start_subscription_checkout, confirm_scheduled_change,
 * cancel_subscription, apply_subscription_payment); here the provider is told:
 *
 *   - a scheduled change is authorised: the old provider subscription stops
 *     at its cycle end, and the new one starts then;
 *   - the plan is cancelled: the provider subscription stops at its cycle end;
 *   - an upgrade is paid: the unused part of the old period is refunded.
 *
 * Provider calls are best effort and safe to repeat: the lifecycle job
 * (processPlanChanges) sends what is still owed every hour.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import { getPaymentProvider, type PaymentProvider } from "@/services/payments";
import type { Database } from "@/types/database";

import type { CancelledSubscription } from "../validations";
import { cancelQuietly, stopRenewal } from "./provider-subscriptions";
import type { WebhookHandler } from "./webhooks";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ008: (e) => new AppError("CONFLICT", { message: sentence(e.message) }),
  },
};
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// ── Scheduled changes ──────────────────────────────────────────────────────

const confirmedSchema = z.object({
  status: z.enum(["confirmed", "ignored", "unknown"]),
  first: z.boolean().optional(),
  tenant_id: z.string().optional(),
  change_id: z.string().optional(),
  subscription_id: z.string().nullable().optional(),
  stop_provider_subscription_id: z.string().nullable().optional(),
  cancel_provider_subscription_ids: z.array(z.string()).optional(),
});
export type ConfirmedChange = z.infer<typeof confirmedSchema>;

/**
 * The owner authorised the payment of a scheduled change (the checkout's
 * verified answer, or Razorpay's subscription.authenticated). Records it once
 * and tells the provider: the current subscription stops renewing, and a
 * scheduled change it replaces is cancelled.
 */
export async function confirmScheduledChange(
  provider: PaymentProvider,
  providerSubscriptionId: string,
): Promise<ConfirmedChange> {
  const { data, error } = await getSupabaseAdminClient().rpc("confirm_scheduled_change", {
    p_provider: provider.name,
    p_provider_subscription_id: providerSubscriptionId,
  });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  const confirmed = confirmedSchema.parse(data);
  if (confirmed.status !== "confirmed") return confirmed;

  if (confirmed.first) {
    logger.info("scheduled change confirmed", {
      tenant_id: confirmed.tenant_id ?? null,
      change_id: confirmed.change_id ?? null,
      provider_subscription_id: providerSubscriptionId,
    });
  }
  if (confirmed.stop_provider_subscription_id && confirmed.subscription_id) {
    await stopRenewal(provider, {
      subscriptionId: confirmed.subscription_id,
      providerSubscriptionId: confirmed.stop_provider_subscription_id,
      tenantId: confirmed.tenant_id,
    });
  }
  if (confirmed.cancel_provider_subscription_ids?.length) {
    await cancelQuietly(provider, confirmed.cancel_provider_subscription_ids);
  }
  return confirmed;
}

/**
 * subscription.authenticated: the owner authorised a provider subscription.
 * Only a scheduled change acts on it; any other is "ignored".
 */
export function subscriptionAuthenticatedHandler(
  getProvider: () => PaymentProvider | null = getPaymentProvider,
): WebhookHandler {
  return async (event) => {
    const provider = getProvider();
    if (!event.subscription || !provider) return "ignored";
    const confirmed = await confirmScheduledChange(provider, event.subscription.id);
    return confirmed.status === "confirmed" ? undefined : "ignored";
  };
}

// ── Cancelling ─────────────────────────────────────────────────────────────

const cancelSchema = z.object({
  status: z.enum(["cancelled", "already"]),
  subscription_id: z.string(),
  ends_at: z.string(),
  provider: z.string(),
  stop_provider_subscription_id: z.string().nullable(),
  cancel_provider_subscription_ids: z.array(z.string()),
});

/**
 * Cancels the plan at the end of the period paid for (subscription.manage).
 * A Razorpay subscription is told not to renew; if that fails, the lifecycle
 * job tries again before the period ends.
 */
export async function cancelSubscription(
  client: Client,
  tenantId: string,
  provider: PaymentProvider | null = getPaymentProvider(),
): Promise<CancelledSubscription> {
  const { data, error } = await client.rpc("cancel_subscription", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  const cancelled = cancelSchema.parse(data);

  if (provider && cancelled.provider === provider.name) {
    if (cancelled.stop_provider_subscription_id) {
      await stopRenewal(provider, {
        subscriptionId: cancelled.subscription_id,
        providerSubscriptionId: cancelled.stop_provider_subscription_id,
        tenantId,
      });
    }
  }
  if (provider && cancelled.cancel_provider_subscription_ids.length > 0) {
    await cancelQuietly(provider, cancelled.cancel_provider_subscription_ids);
  }
  if (cancelled.status === "cancelled") {
    logger.info("subscription cancelled", { tenant_id: tenantId, ends_at: cancelled.ends_at });
  }
  return { endsAt: cancelled.ends_at };
}

/** Undoes a cancellation of a plan paid by hand (subscription.manage). */
export async function resumeSubscription(client: Client, tenantId: string): Promise<void> {
  const { error } = await client.rpc("resume_subscription", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  logger.info("subscription cancellation undone", { tenant_id: tenantId });
}

// ── Refunds of upgrade credits ─────────────────────────────────────────────

const claimedSchema = z.array(
  z.object({
    id: z.string(),
    tenant_id: z.string(),
    provider: z.string(),
    provider_payment_id: z.string(),
    amount: z.coerce.number(),
    currency: z.string(),
    attempts: z.number(),
  }),
);
const finishedSchema = z.object({ status: z.enum(["processed", "pending", "failed"]) });

export interface RefundRun {
  processed: number;
  /** Will be tried again. */
  retrying: number;
  /** Given up on: see subscription_refunds.last_error. */
  failed: number;
}

/**
 * Sends claimed refunds to the provider: the given ones, or every one due.
 * A refund is looked up first (by our id in its notes), so one sent before a
 * crash isn't sent twice.
 */
export async function processRefunds(
  provider: PaymentProvider,
  ids?: readonly string[],
): Promise<RefundRun> {
  const admin = getSupabaseAdminClient();
  const claimed = await admin.rpc("claim_subscription_refunds", ids ? { p_ids: [...ids] } : {});
  if (claimed.error) throw toAppErrorFromDatabase(claimed.error);

  const run: RefundRun = { processed: 0, retrying: 0, failed: 0 };
  for (const refund of claimedSchema.parse(claimed.data)) {
    const fields = {
      tenant_id: refund.tenant_id,
      refund_id: refund.id,
      provider_payment_id: refund.provider_payment_id,
    };
    let providerRefundId: string | undefined;
    let failure: string | undefined;
    if (refund.provider !== provider.name) {
      failure = `no ${refund.provider} provider configured`;
    } else {
      try {
        const existing = await provider.listRefunds(refund.provider_payment_id);
        providerRefundId =
          existing.find((r) => r.notes.refund_id === refund.id)?.id ??
          (
            await provider.refund(refund.provider_payment_id, {
              amountMinor: Math.round(refund.amount * 100),
              notes: { refund_id: refund.id, reason: "upgrade_credit" },
            })
          ).id;
      } catch (cause) {
        failure = message(cause);
      }
    }

    const finished = await admin.rpc(
      "finish_subscription_refund",
      providerRefundId
        ? { p_refund_id: refund.id, p_provider_refund_id: providerRefundId }
        : { p_refund_id: refund.id, p_error: failure },
    );
    if (finished.error) throw toAppErrorFromDatabase(finished.error);
    const { status } = finishedSchema.parse(finished.data);
    if (status === "processed") {
      run.processed += 1;
      logger.info("upgrade credit refunded", { ...fields, provider_refund_id: providerRefundId });
    } else if (status === "failed") {
      run.failed += 1;
      logger.error("upgrade credit refund given up", { ...fields, error: failure ?? null });
    } else {
      run.retrying += 1;
      logger.warn("upgrade credit refund will be retried", { ...fields, error: failure ?? null });
    }
  }
  return run;
}

// ── The hourly sweep ───────────────────────────────────────────────────────

const toStopSchema = z.array(
  z.object({
    subscription_id: z.string(),
    tenant_id: z.string(),
    provider: z.string(),
    provider_subscription_id: z.string(),
  }),
);

export interface PlanChangesRun {
  /** Provider subscriptions told not to renew. */
  stopped: number;
  refunds: RefundRun;
}

/**
 * What is still owed to the provider: renewals to stop (a cancelled plan,
 * or a scheduled change taking over) and upgrade credits to refund. Nothing
 * without a payment provider.
 */
export async function processPlanChanges(
  provider: PaymentProvider | null = getPaymentProvider(),
): Promise<PlanChangesRun> {
  const run: PlanChangesRun = { stopped: 0, refunds: { processed: 0, retrying: 0, failed: 0 } };
  if (!provider) return run;

  const { data, error } = await getSupabaseAdminClient().rpc("subscriptions_to_stop");
  if (error) throw toAppErrorFromDatabase(error);
  for (const target of toStopSchema.parse(data)) {
    if (target.provider !== provider.name) continue;
    const stopped = await stopRenewal(provider, {
      subscriptionId: target.subscription_id,
      providerSubscriptionId: target.provider_subscription_id,
      tenantId: target.tenant_id,
    });
    if (stopped) run.stopped += 1;
  }
  run.refunds = await processRefunds(provider);
  return run;
}
