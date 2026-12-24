/**
 * Booking deposits (FR-APT-16, Task 10.6). Client-safe.
 *
 * A business with its Razorpay account connected can ask customers who book
 * online to pay a deposit: a fixed amount (at most the service's price) or a
 * percentage of the price, set in its booking rules. The booking holds its
 * time for DEPOSIT_HOLD_MINUTES; not paid by then, it is cancelled. The
 * money goes to the business's own account. The database computes and checks
 * everything again (app_private.deposit_amount, settle_deposit).
 *
 * Refunds (Task 10.7): the booking rules say how much of a paid deposit goes
 * back when the booking is cancelled in time, cancelled late, or missed
 * (RefundRules). The booking keeps the rules it was made under, the ones its
 * customer was shown. Staff who can refund may refund it in full instead.
 */
import { formatMoney } from "@/modules/core";

export const DEPOSIT_TYPES = ["none", "fixed", "percent"] as const;
export type DepositType = (typeof DEPOSIT_TYPES)[number];

/** How long a booking waits for its deposit. Keep in step with portal_book. */
export const DEPOSIT_HOLD_MINUTES = 15;

/** The least Razorpay takes: a smaller deposit isn't asked for. */
export const MIN_DEPOSIT = 1;

/** How much of a paid deposit goes back (whole percentages, 0 to 100). */
export interface RefundRules {
  /** Cancelled at least this many hours before the start… */
  cancelCutoffHours: number;
  /** …gets this back. */
  cancelPercent: number;
  /** Cancelled later (at most cancelPercent). */
  lateCancelPercent: number;
  /** Marked a no-show. */
  noShowPercent: number;
}

/** A branch's deposit, as the booking portal shows it. */
export interface DepositRule {
  type: "fixed" | "percent";
  /** fixed: the amount; percent: 1 to 100. */
  value: number;
  /** What goes back if the booking doesn't happen (from the booking portal). */
  refunds?: RefundRules;
}

export const DEPOSIT_STATUSES = ["pending", "paid", "expired", "refunding", "refunded"] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export const DEPOSIT_STATUS_LABEL: Readonly<Record<DepositStatus, string>> = {
  pending: "Deposit to pay",
  paid: "Deposit paid",
  expired: "Deposit not paid",
  refunding: "Deposit being refunded",
  refunded: "Deposit refunded",
};

/** Why it was refunded: late (paid after the time to pay) or the booking rules. */
export const REFUND_REASONS = ["late", "cancelled", "late_cancel", "no_show", "business"] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export const REFUND_REASON_LABEL: Readonly<Record<RefundReason, string>> = {
  late: "paid after the time to pay",
  cancelled: "cancelled in time",
  late_cancel: "cancelled late",
  no_show: "a no-show",
  business: "refunded in full by the business",
};

/** A booking's deposit. */
export interface BookingDeposit {
  id: string;
  amount: number;
  currency: string;
  status: DepositStatus;
  /** The time to pay it ends. */
  expiresAt: string;
  paidAt?: string | null;
  /** refunding, refunded: how much goes back, and why. */
  refundAmount?: number | null;
  refundReason?: RefundReason | null;
  refundedAt?: string | null;
}

/**
 * What Razorpay Checkout opens with to pay a deposit (from the server). No
 * contact details: the browser fills those in from what the customer typed.
 */
export interface DepositCheckout {
  /** The business's key id (public by design). */
  keyId: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  businessName: string;
  description: string;
  /** Checkout closes before the time to pay ends. */
  timeoutSeconds: number;
}

/**
 * What a booking at that price pays now; null for nothing (no rule, or under
 * MIN_DEPOSIT). As app_private.deposit_amount.
 */
export function depositFor(rule: DepositRule | null, price: number): number | null {
  if (!rule) return null;
  const amount =
    rule.type === "fixed" ? Math.min(rule.value, price) : Math.round(price * rule.value) / 100;
  return amount >= MIN_DEPOSIT ? amount : null;
}

/** "A deposit of ₹200 (or the price, if less)" · "A deposit of 25% of the price". */
export function describeDeposit(rule: DepositRule, currency = "INR"): string {
  return rule.type === "fixed"
    ? `A deposit of ${formatMoney(rule.value, currency)} (or the price, if less)`
    : `A deposit of ${rule.value}% of the price`;
}

/** Whole minutes left to pay, never below 0. */
export function minutesLeft(expiresAt: string, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 60_000));
}

/**
 * What goes back of a deposit at that percentage: as end_appointment_deposit,
 * nothing under MIN_DEPOSIT (the least Razorpay refunds).
 */
export function refundFor(amount: number, percent: number): number {
  const refund = Math.round(amount * percent) / 100;
  return refund >= MIN_DEPOSIT ? refund : 0;
}

const hours = (n: number) =>
  n % 24 === 0 ? `${n / 24} day${n === 24 ? "" : "s"}` : `${n} hour${n === 1 ? "" : "s"}`;

const share = (percent: number) =>
  percent >= 100
    ? "the deposit is refunded in full"
    : percent <= 0
      ? "the deposit isn't refunded"
      : `${percent}% of the deposit is refunded`;

/**
 * The refund rules in plain sentences, for the booking rules page and the
 * booking portal (shown before paying).
 */
export function describeRefunds(rules: RefundRules): string[] {
  const cancel =
    rules.cancelCutoffHours === 0
      ? [`Cancelled before it starts: ${share(rules.cancelPercent)}.`]
      : [
          `Cancelled at least ${hours(rules.cancelCutoffHours)} before: ${share(rules.cancelPercent)}.`,
          `Cancelled later: ${share(rules.lateCancelPercent)}.`,
        ];
  return [...cancel, `Not turning up: ${share(rules.noShowPercent)}.`];
}
