/**
 * Subscribing online (§16.3). The page asks for a checkout; the database
 * prices it (start_subscription_checkout: plan, add-ons, GST) and keeps it
 * pending; here a Razorpay plan for that charge and a Razorpay subscription
 * are made for it, and the page opens Razorpay Checkout on that
 * subscription. The subscription is activated only by the verified
 * subscription.charged webhook (apply_subscription_payment), never by the
 * page: verifyCheckoutPayment only tells the page the payment was genuine.
 *
 * The first charge is taken at once: a business still in its trial gives up
 * the days left when it subscribes.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import { BILLING_CYCLES, type BillingCycle } from "@/modules/saas";
import { getPaymentProvider, type PaymentProvider } from "@/services/payments";
import type { Database } from "@/types/database";

import type {
  Checkout,
  CheckoutQuote,
  CheckoutVerified,
  StartCheckoutInput,
  VerifyCheckoutInput,
} from "../validations";
import { ensureProviderPlan } from "./provider-plans";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ008: (e) => new AppError("CONFLICT", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
  },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

/**
 * How many cycles the provider subscription runs (Razorpay needs a number):
 * ten years. Plan changes and cancellations end it sooner.
 */
export const TOTAL_COUNT: Record<BillingCycle, number> = { monthly: 120, yearly: 10 };

const NOT_SET_UP = "Paying online isn't set up yet. Contact support to change your plan.";

const quoteSchema = z.object({
  plan_key: z.string(),
  plan_name: z.string(),
  billing_cycle: z.enum(BILLING_CYCLES),
  currency: z.string(),
  lines: z.array(
    z.object({
      type: z.enum(["plan", "module"]),
      key: z.string(),
      name: z.string(),
      amount: z.coerce.number(),
    }),
  ),
  subtotal: z.coerce.number(),
  tax_rate: z.coerce.number(),
  tax_amount: z.coerce.number(),
  total: z.coerce.number(),
});
const startedSchema = quoteSchema.extend({
  change_id: z.string(),
  reused: z.boolean(),
  provider_subscription_id: z.string().nullable(),
  abandoned_provider_subscription_ids: z.array(z.string()),
});

function toQuote(row: z.infer<typeof quoteSchema>): CheckoutQuote {
  return {
    planKey: row.plan_key,
    planName: row.plan_name,
    billingCycle: row.billing_cycle,
    currency: row.currency,
    lines: row.lines,
    subtotal: row.subtotal,
    taxRate: row.tax_rate,
    taxAmount: row.tax_amount,
    total: row.total,
  };
}

/** What the plan would cost the business each cycle (subscription.view). */
export async function getCheckoutQuote(
  client: Client,
  tenantId: string,
  planKey: string,
  billingCycle: BillingCycle,
): Promise<CheckoutQuote> {
  const { data, error } = await client.rpc("subscription_quote", {
    p_tenant_id: tenantId,
    p_plan_key: planKey,
    p_billing_cycle: billingCycle,
  });
  if (error) throw dbError(error);
  return toQuote(quoteSchema.parse(data));
}

/** Cancels provider subscriptions nobody will pay for. Failures are logged, not thrown. */
async function cancelQuietly(provider: PaymentProvider, ids: readonly string[]): Promise<void> {
  const results = await Promise.allSettled(
    ids.map((id) => provider.cancelSubscription(id, { atCycleEnd: false })),
  );
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      logger.warn("provider subscription not cancelled", {
        provider: provider.name,
        provider_subscription_id: ids[i],
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
    }
  });
}

/**
 * Starts (or reopens) a checkout for the plan (subscription.manage, owners).
 * FEATURE_DISABLED when no payment provider is configured.
 */
export async function startCheckout(
  client: Client,
  business: { tenantId: string; name: string; email: string | null },
  input: StartCheckoutInput,
  provider: PaymentProvider | null = getPaymentProvider(),
): Promise<Checkout> {
  if (!provider) throw new AppError("FEATURE_DISABLED", { message: NOT_SET_UP });

  const { data, error } = await client.rpc("start_subscription_checkout", {
    p_tenant_id: business.tenantId,
    p_plan_key: input.planKey,
    p_billing_cycle: input.billingCycle,
  });
  if (error) throw dbError(error);
  const started = startedSchema.parse(data);

  let subscriptionId = started.provider_subscription_id;
  if (!subscriptionId) {
    const amountMinor = Math.round(started.total * 100);
    const planId = await ensureProviderPlan(provider, {
      cycle: started.billing_cycle,
      amountMinor,
      currency: started.currency,
    });
    try {
      const created = await provider.createSubscription({
        planId,
        totalCount: TOTAL_COUNT[started.billing_cycle],
        notes: { tenant_id: business.tenantId, change_id: started.change_id },
      });
      subscriptionId = created.id;
    } catch (cause) {
      throw new AppError("INTERNAL", {
        message: "The payment provider refused the subscription.",
        cause,
      });
    }

    const attached = await getSupabaseAdminClient().rpc("attach_checkout_subscription", {
      p_change_id: started.change_id,
      p_provider_plan_id: planId,
      p_provider_subscription_id: subscriptionId,
    });
    if (attached.error) {
      await cancelQuietly(provider, [subscriptionId]);
      throw dbError(attached.error);
    }
    logger.info("checkout started", {
      tenant_id: business.tenantId,
      change_id: started.change_id,
      provider_subscription_id: subscriptionId,
    });
  }
  if (started.abandoned_provider_subscription_ids.length > 0) {
    await cancelQuietly(provider, started.abandoned_provider_subscription_ids);
  }

  return {
    ...toQuote(started),
    changeId: started.change_id,
    keyId: provider.publicKey,
    subscriptionId,
    prefill: { name: business.name, email: business.email },
  };
}

/**
 * Checks the payment response Razorpay Checkout gave the page. For the page
 * only (to say "payment received"): the webhook applies the payment.
 */
export async function verifyCheckoutPayment(
  client: Client,
  tenantId: string,
  input: VerifyCheckoutInput,
  provider: PaymentProvider | null = getPaymentProvider(),
): Promise<CheckoutVerified> {
  if (!provider) throw new AppError("FEATURE_DISABLED", { message: NOT_SET_UP });

  const { data, error } = await client
    .from("subscription_changes")
    .select("status")
    .eq("tenant_id", tenantId)
    .eq("provider", provider.name)
    .eq("provider_subscription_id", input.subscriptionId)
    .maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "That checkout isn't this business's." });

  if (!provider.verifyCheckout(input)) {
    logger.warn("checkout signature refused", {
      tenant_id: tenantId,
      provider_subscription_id: input.subscriptionId,
    });
    throw new AppError("VALIDATION_FAILED", {
      message: "The payment response doesn't match the checkout.",
    });
  }
  return { status: data.status === "paid" ? "paid" : "pending" };
}
