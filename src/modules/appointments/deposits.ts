/**
 * Booking deposits (FR-APT-16, Task 10.6). Client-safe.
 *
 * A business with its Razorpay account connected can ask customers who book
 * online to pay a deposit: a fixed amount (at most the service's price) or a
 * percentage of the price, set in its booking rules. The booking holds its
 * time for DEPOSIT_HOLD_MINUTES; not paid by then, it is cancelled. The
 * money goes to the business's own account. The database computes and checks
 * everything again (app_private.deposit_amount, settle_deposit).
 */
import { formatMoney } from "@/modules/core";

export const DEPOSIT_TYPES = ["none", "fixed", "percent"] as const;
export type DepositType = (typeof DEPOSIT_TYPES)[number];

/** How long a booking waits for its deposit. Keep in step with portal_book. */
export const DEPOSIT_HOLD_MINUTES = 15;

/** The least Razorpay takes: a smaller deposit isn't asked for. */
export const MIN_DEPOSIT = 1;

/** A branch's deposit, as the booking portal shows it. */
export interface DepositRule {
  type: "fixed" | "percent";
  /** fixed: the amount; percent: 1 to 100. */
  value: number;
}

export const DEPOSIT_STATUSES = ["pending", "paid", "expired", "refunded"] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export const DEPOSIT_STATUS_LABEL: Readonly<Record<DepositStatus, string>> = {
  pending: "Deposit to pay",
  paid: "Deposit paid",
  expired: "Deposit not paid",
  refunded: "Deposit refunded",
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
