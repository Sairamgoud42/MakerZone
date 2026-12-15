/**
 * The provider's plan for a charge (§16.3 "plan sync"). A business pays its
 * plan, its add-on modules and GST every cycle, and a Razorpay subscription
 * charges one plan's amount, so plans are kept per charge (amount and cycle):
 * found in platform.provider_plans, or created at the provider the first time
 * and saved. Razorpay plans can't be changed; a new amount is a new plan.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { formatMoney } from "@/modules/core";
import type { PaymentProvider, ProviderBillingCycle } from "@/services/payments";

export interface Charge {
  cycle: ProviderBillingCycle;
  /** Charged every cycle, tax included, in the smallest unit (paise). */
  amountMinor: number;
  currency: string;
}

const CYCLE_WORD: Record<ProviderBillingCycle, string> = { monthly: "month", yearly: "year" };

/** "₹1,178.82 a month": how the plan reads in the provider's dashboard. */
export function chargeName(charge: Charge): string {
  return `${formatMoney(charge.amountMinor / 100, charge.currency)} a ${CYCLE_WORD[charge.cycle]}`;
}

/** The provider's plan id for this charge, creating the plan if it's the first. */
export async function ensureProviderPlan(
  provider: PaymentProvider,
  charge: Charge,
): Promise<string> {
  if (!Number.isInteger(charge.amountMinor) || charge.amountMinor < 100) {
    throw new AppError("VALIDATION_FAILED", {
      message: "A subscription charge must be a whole number of paise, at least ₹1.",
    });
  }
  const admin = getSupabaseAdminClient();
  const key = {
    p_provider: provider.name,
    p_billing_cycle: charge.cycle,
    p_currency: charge.currency,
    p_amount_minor: charge.amountMinor,
  };

  const found = await admin.rpc("provider_plan", key);
  if (found.error) throw toAppErrorFromDatabase(found.error);
  if (found.data) return found.data;

  let created: { id: string };
  try {
    created = await provider.createPlan({
      cycle: charge.cycle,
      amountMinor: charge.amountMinor,
      currency: charge.currency,
      name: chargeName(charge),
      description: "Platform subscription, GST included",
      notes: { source: "makerzone" },
    });
  } catch (cause) {
    throw new AppError("INTERNAL", { message: "The payment provider refused the plan.", cause });
  }

  // Another request may have saved a plan for this charge meanwhile: its id wins.
  const saved = await admin.rpc("save_provider_plan", { ...key, p_provider_plan_id: created.id });
  if (saved.error) throw toAppErrorFromDatabase(saved.error);
  return saved.data;
}
