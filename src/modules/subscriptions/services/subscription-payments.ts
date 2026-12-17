/**
 * Payments for the platform subscription, from verified webhooks (§16.3).
 * Razorpay sends subscription.charged for every successful charge: the first
 * one of a checkout puts the business on the plan it chose, later ones renew
 * the period. apply_subscription_payment does both in one transaction and
 * records each payment once, so a webhook delivered twice changes nothing.
 * Then the GST invoice (and an upgrade's credit note) is issued (Task 9.5).
 */
import "server-only";

import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import {
  getPaymentProvider,
  type PaymentProvider,
  type ProviderName,
  type ProviderPayment,
  type ProviderSubscription,
} from "@/services/payments";

import { issueInvoicesQuietly } from "./invoices";
import { processRefunds } from "./plan-changes";
import { cancelQuietly } from "./provider-subscriptions";
import type { WebhookHandler } from "./webhooks";

const appliedSchema = z.object({
  status: z.enum(["applied", "duplicate", "unknown", "inactive"]),
  kind: z.enum(["subscribed", "renewed", "inactive"]).optional(),
  /** The checkout's kind, for the first payment of one (Task 9.4). */
  change_kind: z.enum(["subscribe", "upgrade", "scheduled"]).nullable().optional(),
  tenant_id: z.string().optional(),
  subscription_id: z.string().optional(),
  replaced_provider_subscription_id: z.string().nullable().optional(),
  /** Other checkouts this one ended (a scheduled change that won't start). */
  cancel_provider_subscription_ids: z.array(z.string()).optional(),
  /** An upgrade's credit, to refund. */
  refund_id: z.string().nullable().optional(),
});
export type AppliedPayment = z.infer<typeof appliedSchema>;

/** Records a captured payment and activates or renews the subscription it paid for. */
export async function applySubscriptionPayment(
  provider: ProviderName,
  subscription: ProviderSubscription,
  payment: ProviderPayment,
): Promise<AppliedPayment> {
  const { data, error } = await getSupabaseAdminClient().rpc("apply_subscription_payment", {
    p_provider: provider,
    p_subscription: {
      id: subscription.id,
      current_start: subscription.currentStart?.toISOString() ?? null,
      current_end: subscription.currentEnd?.toISOString() ?? null,
    },
    p_payment: {
      id: payment.id,
      // Rupees, as the database keeps money; the provider counts paise.
      amount: payment.amountMinor / 100,
      currency: payment.currency,
      method: payment.method,
      invoice_id: payment.invoiceId,
      paid_at: payment.createdAt.toISOString(),
    },
  });
  if (error) throw toAppErrorFromDatabase(error);
  return appliedSchema.parse(data);
}

/**
 * subscription.charged: a charge succeeded. Ignored when it isn't for a
 * subscription made here (another product on the same Razorpay account).
 */
export function subscriptionChargedHandler(
  getProvider: () => PaymentProvider | null = getPaymentProvider,
): WebhookHandler {
  return async (event) => {
    const { subscription, payment } = event;
    if (!subscription || !payment || payment.status !== "captured") {
      logger.warn("subscription charge without a captured payment", {
        event_id: event.id,
        payment_status: payment?.status ?? null,
      });
      return "ignored";
    }

    const applied = await applySubscriptionPayment("razorpay", subscription, payment);
    const fields = {
      event_id: event.id,
      provider_subscription_id: subscription.id,
      provider_payment_id: payment.id,
      tenant_id: applied.tenant_id ?? null,
    };
    if (applied.status === "unknown") {
      logger.warn("payment for an unknown subscription", fields);
      return "ignored";
    }
    if (applied.status === "duplicate") {
      logger.info("subscription payment already recorded", fields);
    } else if (applied.status === "inactive") {
      // Paid after the subscription ended: recorded, for a refund or a manual fix.
      logger.warn("payment for an ended subscription", fields);
    } else {
      logger.info("subscription payment applied", {
        ...fields,
        kind: applied.kind ?? null,
        change_kind: applied.change_kind ?? null,
      });
    }

    await afterSubscriptionPayment(getProvider(), applied, fields);
  };
}

/**
 * What follows a recorded payment, from its webhook or the reconciliation:
 * the provider subscriptions it replaced are ended, an upgrade's credit is
 * refunded, and the GST invoice is issued. Failures are logged, not thrown:
 * the hourly job sends what is still owed.
 */
export async function afterSubscriptionPayment(
  provider: PaymentProvider | null,
  applied: AppliedPayment,
  fields: Record<string, unknown>,
): Promise<void> {
  // The business now pays through a new provider subscription: end the old one.
  const replaced = applied.replaced_provider_subscription_id;
  if (replaced) {
    try {
      if (!provider) throw new Error("payment provider not configured");
      await provider.cancelSubscription(replaced, { atCycleEnd: false });
    } catch (cause) {
      logger.warn("replaced provider subscription not cancelled", {
        ...fields,
        replaced_provider_subscription_id: replaced,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }
  if (provider && applied.cancel_provider_subscription_ids?.length) {
    await cancelQuietly(provider, applied.cancel_provider_subscription_ids);
  }
  // An upgrade: refund the unused days now. If it fails, the hourly job retries.
  if (provider && applied.refund_id) {
    try {
      await processRefunds(provider, [applied.refund_id]);
    } catch (cause) {
      logger.warn("upgrade credit not refunded yet", {
        ...fields,
        refund_id: applied.refund_id,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }
  // The payment's GST invoice, and the credit note of a refund just sent.
  await issueInvoicesQuietly(fields);
}
