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

/**
 * How choosing a plan happens (Task 9.4):
 *   subscribe  starts now, charged in full (a trial, a plan paid by hand, past due, lapsed)
 *   upgrade    a higher plan while paying online: starts now, charged in full, and the
 *              unused part of the last payment is refunded
 *   scheduled  a lower plan, the other cycle, or keeping a cancelled plan: starts when
 *              the paid period ends; the owner only authorises the payment now
 */
export type ChangeKind = "subscribe" | "upgrade" | "scheduled";

/** A count the business is over on a plan, which stops it from choosing that plan. */
export interface OverLimit {
  metric: string;
  name: string;
  used: number;
  limit: number;
}

/** What a plan costs the business each cycle, and how choosing it would happen. */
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
  /** current: the plan and cycle the business already pays for. */
  kind: ChangeKind | "current";
  /** scheduled: when the new plan starts. */
  startsAt: string | null;
  /** upgrade: about what would be refunded if paid now (GST included). */
  creditEstimate: number;
  /** Counts over this plan's limits: the plan can't be chosen until they're reduced. */
  overLimits: OverLimit[];
}

/** Everything the page needs to open Razorpay Checkout. */
export interface Checkout extends Omit<CheckoutQuote, "kind" | "overLimits"> {
  kind: ChangeKind;
  changeId: string;
  /** The provider's public key. */
  keyId: string;
  /** The provider subscription the first payment is made for. */
  subscriptionId: string;
  /** Shown filled in on the checkout. */
  prefill: { name: string; email: string | null };
}

/**
 * A GST document the platform issued (Task 9.5): a tax invoice for a payment
 * or a credit note for a refund. Its PDF: /api/v1/subscription/invoices/{id}/pdf.
 */
export interface SubscriptionDocumentRef {
  id: string;
  /** "MZ/26-27/00001", "MZCN/26-27/0001" */
  number: string;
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
  /** Its tax invoice; null until issued (moments after the payment). */
  invoice: SubscriptionDocumentRef | null;
}

/** A plan change the owner authorised, starting when the paid period ends (Task 9.4). */
export interface ScheduledChange {
  planName: string;
  billingCycle: BillingCycle;
  startsAt: string;
  /** Charged each cycle from then, GST included. */
  total: number;
  currency: string;
}

/** A refund of a subscription payment (an upgrade's credit for the unused days). */
export interface SubscriptionRefund {
  id: string;
  amount: number;
  currency: string;
  /** pending and processing: being sent; processed: sent; failed: support looks into it. */
  status: "pending" | "processing" | "processed" | "failed";
  createdAt: string;
  processedAt: string | null;
  /** Its credit note, issued once the refund is sent. */
  creditNote: SubscriptionDocumentRef | null;
}

export interface OnlinePayments {
  /** A payment provider is configured. */
  enabled: boolean;
  /**
   * The business pays through it and the subscription renews (active, not
   * cancelled): choosing a plan changes it (an upgrade now, or a change from
   * the period end). Otherwise choosing a plan pays for it now.
   */
  payingOnline: boolean;
  /** Who takes the payments of the live subscription: manual (by hand) or razorpay. */
  provider: string | null;
  /** The authorised change waiting for the period end, if any. */
  scheduledChange: ScheduledChange | null;
  /** Most recent first. */
  payments: SubscriptionPayment[];
  /** Most recent first. */
  refunds: SubscriptionRefund[];
}

export interface CheckoutVerified {
  /**
   * paid: the webhook has already applied the payment; pending: it will
   * shortly; scheduled: the authorisation is recorded, the plan starts later.
   */
  status: "pending" | "paid" | "scheduled";
}

/** POST /api/v1/subscription/cancel */
export interface CancelledSubscription {
  /** Everything works until then. */
  endsAt: string;
}

/**
 * Who made a change in the subscription history (Task 9.8): a member of the
 * business, MakerZone (the Super Admin console), or nobody (webhooks and jobs).
 */
export type HistoryActor =
  | { kind: "member"; name: string | null; isYou: boolean }
  | { kind: "makerzone" }
  | { kind: "automatic" };

/**
 * One change in the subscription history. type is a subscription event
 * (created, status_changed, plan_changed, cancel_scheduled, cancel_undone,
 * plan_assigned, trial_extended, comped, addon_added, addon_removed,
 * payment_received), change_scheduled or refund; the other fields are set
 * where they apply.
 */
export interface HistoryEntry {
  type: string;
  fromStatus: string | null;
  toStatus: string | null;
  /** The plan after the change (or the one scheduled), by name. */
  plan: string | null;
  /** The plan before it, when the plan changed. */
  previousPlan: string | null;
  billingCycle: BillingCycle | null;
  /** Payments, refunds and scheduled changes, GST included. */
  amount: number | null;
  currency: string | null;
  /** How a payment was made: upi, card, … */
  method: string | null;
  /** A payment renewing the subscription (not starting or changing it). */
  renewal: boolean;
  /** Paid until, trial until, or when a scheduled change starts. */
  until: string | null;
  /** The add-on module, by name. */
  module: string | null;
  /** refund: pending, processing, processed, failed · change_scheduled: pending, paid, cancelled. */
  status: string | null;
  /** The payment's invoice or the refund's credit note. */
  document: SubscriptionDocumentRef | null;
}

/** The changes made in one moment (one transaction), by one actor. */
export interface HistoryMoment {
  at: string;
  actor: HistoryActor;
  entries: HistoryEntry[];
}

export interface SubscriptionHistory {
  /** The business's time zone, to show the times in. */
  timezone: string;
  /** Newest first. */
  moments: HistoryMoment[];
  /** Pass as before for the next (older) page; null on the last page. */
  nextBefore: string | null;
}
