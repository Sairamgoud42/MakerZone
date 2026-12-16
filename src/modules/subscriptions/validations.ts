/**
 * Paying for the platform subscription online (§16.3): what the subscription
 * page sends and gets back. Client-safe.
 */
import { z } from "zod";

import { BILLING_CYCLES, PLAN_KEY, type BillingCycle } from "@/modules/saas";

/** GET /api/v1/subscription/quote?plan=&cycle= */
export const checkoutQuoteQuerySchema = z.strictObject({
  plan: z.string().regex(PLAN_KEY, { error: "Choose a plan." }),
  cycle: z.enum(BILLING_CYCLES, { error: "Choose monthly or yearly." }),
});

/** POST /api/v1/subscription/checkout */
export const startCheckoutSchema = z.strictObject({
  planKey: z.string().regex(PLAN_KEY, { error: "Choose a plan." }),
  billingCycle: z.enum(BILLING_CYCLES, { error: "Choose monthly or yearly." }),
});
export type StartCheckoutInput = z.infer<typeof startCheckoutSchema>;

/** POST /api/v1/subscription/checkout/verify: what Razorpay Checkout hands the page. */
export const verifyCheckoutSchema = z.strictObject({
  subscriptionId: z.string().regex(/^sub_[A-Za-z0-9]+$/, { error: "Not a subscription id." }),
  paymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/, { error: "Not a payment id." }),
  signature: z.string().regex(/^[0-9a-f]{64}$/, { error: "Not a payment signature." }),
});
export type VerifyCheckoutInput = z.infer<typeof verifyCheckoutSchema>;

export interface CheckoutLine {
  type: "plan" | "module";
  key: string;
  name: string;
  /** Each cycle, GST-exclusive. */
  amount: number;
}

/** What a plan costs the business each cycle. */
export interface CheckoutQuote {
  planKey: string;
  planName: string;
  billingCycle: BillingCycle;
  currency: string;
  /** The plan first, then the add-on modules the business keeps. */
  lines: CheckoutLine[];
  subtotal: number;
  /** GST, in percent. */
  taxRate: number;
  taxAmount: number;
  /** Charged every cycle. */
  total: number;
}

/** Everything the page needs to open Razorpay Checkout. */
export interface Checkout extends CheckoutQuote {
  changeId: string;
  /** The provider's public key. */
  keyId: string;
  /** The provider subscription the first payment is made for. */
  subscriptionId: string;
  /** Shown filled in on the checkout. */
  prefill: { name: string; email: string | null };
}

/** A payment for the subscription, as charged (GST included). */
export interface SubscriptionPayment {
  id: string;
  amount: number;
  currency: string;
  /** upi, card, netbanking, … as the provider reports it. */
  method: string | null;
  paidAt: string;
  /** The end of the period it paid for (null when it reactivated nothing). */
  paidUntil: string | null;
}

export interface OnlinePayments {
  /** A payment provider is configured. */
  enabled: boolean;
  /**
   * The business pays through it and the subscription renews (active, not
   * cancelled): checkout is refused until plan changes (9.4). Past due or
   * cancelled, the owner may pay again.
   */
  payingOnline: boolean;
  /** Who takes the payments of the live subscription: manual (by hand) or razorpay. */
  provider: string | null;
  /** Most recent first. */
  payments: SubscriptionPayment[];
}

export interface CheckoutVerified {
  /** paid: the webhook has already applied the payment; pending: it will shortly. */
  status: "pending" | "paid";
}
