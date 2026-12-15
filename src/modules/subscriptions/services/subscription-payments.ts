/**
 * Payments for the platform subscription, from verified webhooks (§16.3).
 * Razorpay sends subscription.charged for every successful charge: the first
 * one of a checkout puts the business on the plan it chose, later ones renew
 * the period. apply_subscription_payment does both in one transaction and
 * records each payment once, so a webhook delivered twice changes nothing.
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

import type { WebhookHandler } from "./webhooks";

const appliedSchema = z.object({
  status: z.enum(["applied", "duplicate", "unknown", "inactive"]),
  kind: z.enum(["subscribed", "renewed", "inactive"]).optional(),
  tenant_id: z.string().optional(),
  subscription_id: z.string().optional(),
  replaced_provider_subscription_id: z.string().nullable().optional(),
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
      logger.info("subscription payment applied", { ...fields, kind: applied.kind ?? null });
    }

    // The business now pays through a new provider subscription: end the old one.
    const replaced = applied.replaced_provider_subscription_id;
    if (replaced) {
      const provider = getProvider();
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
  };
}
