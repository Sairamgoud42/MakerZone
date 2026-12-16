/**
 * Ending provider subscriptions. Each plan change makes a new one (§16.3), so
 * old ones are cancelled now (nobody pays for them) or told not to renew (the
 * period paid for runs to its end). Both are best effort: failures are logged,
 * and the subscription lifecycle job tries renewals again (subscriptions_to_stop).
 */
import "server-only";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { PaymentProvider } from "@/services/payments";

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Cancels provider subscriptions nobody will pay for. Failures are logged, not thrown. */
export async function cancelQuietly(
  provider: PaymentProvider,
  ids: readonly string[],
): Promise<void> {
  const results = await Promise.allSettled(
    ids.map((id) => provider.cancelSubscription(id, { atCycleEnd: false })),
  );
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      logger.warn("provider subscription not cancelled", {
        provider: provider.name,
        provider_subscription_id: ids[i],
        error: message(result.reason),
      });
    }
  });
}

/**
 * Tells the provider not to renew a live subscription (it ends with the
 * period paid for), and records that it was told. False when it failed.
 */
export async function stopRenewal(
  provider: PaymentProvider,
  target: { subscriptionId: string; providerSubscriptionId: string; tenantId?: string },
): Promise<boolean> {
  const fields = {
    tenant_id: target.tenantId ?? null,
    provider_subscription_id: target.providerSubscriptionId,
  };
  try {
    await provider.cancelSubscription(target.providerSubscriptionId, { atCycleEnd: true });
  } catch (cause) {
    logger.warn("provider subscription renewal not stopped", { ...fields, error: message(cause) });
    return false;
  }
  const { error } = await getSupabaseAdminClient().rpc("mark_provider_cancel_requested", {
    p_subscription_id: target.subscriptionId,
    p_provider_subscription_id: target.providerSubscriptionId,
  });
  if (error) {
    // The provider was told; asking again next run is harmless.
    logger.warn("provider renewal stop not recorded", { ...fields, error: error.message });
    return false;
  }
  logger.info("provider subscription renewal stopped", fields);
  return true;
}
