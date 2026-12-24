/**
 * The payment provider behind platform subscriptions (§16.3), as the rest of
 * the app sees it. Razorpay now; Stripe later behind the same interface.
 * Amounts are in the currency's smallest unit (paise), as providers count them.
 */

export type ProviderName = "razorpay";
export type ProviderBillingCycle = "monthly" | "yearly";

/** A provider subscription, normalised. */
export interface ProviderSubscription {
  id: string;
  /**
   * Razorpay: created · authenticated · active · pending (a charge failed,
   * retrying) · halted (retries used up) · cancelled · completed · expired · paused.
   */
  status: string;
  planId: string;
  /** The cycle being paid for, once there is one. */
  currentStart: Date | null;
  currentEnd: Date | null;
  /** When the next charge is due. */
  chargeAt: Date | null;
  /** The provider's page for the first payment. */
  shortUrl: string | null;
  paidCount: number;
  totalCount: number | null;
  notes: Record<string, string>;
}

/** A payment, normalised. */
export interface ProviderPayment {
  id: string;
  amountMinor: number;
  currency: string;
  /** Razorpay: created · authorized · captured · refunded · failed. */
  status: string;
  method: string | null;
  invoiceId: string | null;
  orderId: string | null;
  /** Why it failed (failed payments only). */
  error: { code: string | null; description: string | null } | null;
  createdAt: Date;
}

/** A paid charge of a subscription: the payment and the cycle it paid for. */
export interface ProviderCharge {
  /** The provider's invoice for the cycle (Razorpay's, not our GST invoice). */
  invoiceId: string;
  paymentId: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
}

export interface ProviderRefund {
  id: string;
  paymentId: string;
  amountMinor: number;
  status: string;
  /** What we attached when refunding (e.g. our refund id). */
  notes: Record<string, string>;
}

/** A webhook event, normalised. Other entities stay in `payload`. */
export interface ProviderEvent {
  /** Unique per event: handling it twice must change nothing. */
  id: string;
  /** e.g. "subscription.charged", "payment.failed". */
  type: string;
  createdAt: Date;
  subscription: ProviderSubscription | null;
  payment: ProviderPayment | null;
  /** The event as sent, for storage. */
  payload: Record<string, unknown>;
}

export interface CreatePlanInput {
  cycle: ProviderBillingCycle;
  /** Charged every cycle, tax included. */
  amountMinor: number;
  currency: string;
  name: string;
  description?: string;
  notes?: Record<string, string>;
}

export interface CreateSubscriptionInput {
  planId: string;
  /** How many cycles to charge (Razorpay needs a number). */
  totalCount: number;
  /** First charge later than now (e.g. at the end of a trial). */
  startAt?: Date;
  /** Let the provider email and text the customer its own payment link. */
  customerNotify?: boolean;
  notes?: Record<string, string>;
}

/** Calls to the provider's API. Failures throw PaymentProviderError. */
export interface PaymentProvider {
  readonly name: ProviderName;
  /** The key the browser checkout opens with (public by design). */
  readonly publicKey: string;
  createPlan(input: CreatePlanInput): Promise<{ id: string }>;
  createSubscription(input: CreateSubscriptionInput): Promise<ProviderSubscription>;
  fetchSubscription(id: string): Promise<ProviderSubscription>;
  cancelSubscription(id: string, options: { atCycleEnd: boolean }): Promise<ProviderSubscription>;
  /** The subscription's paid charges, oldest first (to find payments a webhook missed). */
  listCharges(subscriptionId: string): Promise<ProviderCharge[]>;
  fetchPayment(id: string): Promise<ProviderPayment>;
  /** Refunds a captured payment, in full without an amount. */
  refund(
    paymentId: string,
    input?: { amountMinor?: number; notes?: Record<string, string> },
  ): Promise<ProviderRefund>;
  /** The refunds made from a payment (to check one was sent before sending it again). */
  listRefunds(paymentId: string): Promise<ProviderRefund[]>;
  /**
   * Whether the checkout's payment response is genuine. For the page only:
   * a subscription is activated by the verified webhook, never by this.
   */
  verifyCheckout(input: { subscriptionId: string; paymentId: string; signature: string }): boolean;
}

/** An order: what a customer pays once, e.g. a booking's deposit (Task 10.6). */
export interface ProviderOrder {
  id: string;
  amountMinor: number;
  currency: string;
  /** Razorpay: created · attempted · paid. */
  status: string;
}

export interface CreateOrderInput {
  amountMinor: number;
  currency: string;
  /** Ours, at most 40 characters (e.g. the deposit's id). */
  receipt: string;
  notes?: Record<string, string>;
}

/**
 * A business's own account (Task 10.6): one-off payments it collects from its
 * customers. The platform never holds the money. Failures throw
 * PaymentProviderError.
 */
export interface CollectionAccount {
  readonly provider: ProviderName;
  /** The key Checkout opens with (public by design). */
  readonly publicKey: string;
  /** Whether the key pair works: false when the provider refuses it. */
  verifyKeys(): Promise<boolean>;
  createOrder(input: CreateOrderInput): Promise<ProviderOrder>;
  /** The order's payments, whatever their status. */
  listOrderPayments(orderId: string): Promise<ProviderPayment[]>;
  /** Captures an authorized payment (an account that doesn't capture on its own). */
  capturePayment(
    paymentId: string,
    amountMinor: number,
    currency: string,
  ): Promise<ProviderPayment>;
  /** Refunds a captured payment, in full without an amount. */
  refund(
    paymentId: string,
    input?: { amountMinor?: number; notes?: Record<string, string> },
  ): Promise<ProviderRefund>;
  listRefunds(paymentId: string): Promise<ProviderRefund[]>;
}

/** Incoming webhooks from one provider. */
export interface WebhookReceiver {
  readonly provider: ProviderName;
  /** Whether the provider signed this body (checked on the raw text, before parsing). */
  verify(rawBody: string, headers: Headers): boolean;
  /** The event, normalised. Throws on a body that isn't one. */
  parse(rawBody: string, headers: Headers): ProviderEvent;
}

/** The provider refused a request, or couldn't be reached (status 0). */
export class PaymentProviderError extends Error {
  readonly provider: ProviderName;
  readonly status: number;
  readonly code: string | null;
  readonly field: string | null;

  constructor(
    provider: ProviderName,
    status: number,
    detail: { code?: string | null; description?: string | null; field?: string | null },
    options?: { cause?: unknown },
  ) {
    super(detail.description || `${provider} answered ${status}`, options);
    this.name = "PaymentProviderError";
    this.provider = provider;
    this.status = status;
    this.code = detail.code ?? null;
    this.field = detail.field ?? null;
  }
}
