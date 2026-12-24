/**
 * Booking deposits (FR-APT-16, Task 10.6), server side. The customer pays
 * into the business's own Razorpay account (its keys in Vault, read with
 * payment_account_credentials). Nothing the browser says is trusted: whether
 * a deposit was paid is always asked of Razorpay (the order's payments), then
 * recorded by settle_deposit. There are no webhooks from businesses' accounts,
 * so the deposit job (every 5 minutes) asks about the deposits that need it:
 * pending ones (a customer who paid and closed the page), those whose time
 * ran out (the booking is cancelled), and for a day the expired ones (a
 * payment that came late, refunded in full).
 *
 *   settle_deposit says   here
 *   paid                  done; the booking's messages went out
 *   late · duplicate · mismatch
 *                         refunded in full (once: an existing refund is reused),
 *                         then record_deposit_refund
 *   pending · expired · refunding · refunded
 *                         nothing to do
 *
 * Refunds under the booking rules (Task 10.7): cancelling a booking or marking
 * it a no-show decides what goes back (set_appointment_status: the deposit is
 * then refunding). refundEndedBooking makes that refund straight after; the
 * job makes the ones that failed then (deposit_refunds_due), each once.
 */
import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import {
  PaymentProviderError,
  getCollectionAccount,
  type CollectionAccount,
  type ProviderPayment,
} from "@/services/payments";

import type { BookingDeposit, DepositCheckout, DepositStatus } from "../deposits";

/** Checkout isn't opened with less time than this left to pay. */
const MIN_CHECKOUT_SECONDS = 90;
/** Checkout closes this long before the time to pay ends. */
const CHECKOUT_MARGIN_SECONDS = 60;
/** Deposits asked about per run of the job. */
export const DEPOSIT_SWEEP_LIMIT = 100;

export const PAYMENT_UNAVAILABLE =
  "Online payment isn't available for this business right now. Please try again later or call them.";

const credentialsSchema = z.object({
  provider: z.literal("razorpay"),
  key_id: z.string().min(1),
  key_secret: z.string().min(1),
});

/** The business's own account; null when none is connected. */
export async function collectionAccountFor(tenantId: string): Promise<CollectionAccount | null> {
  const { data, error } = await getSupabaseAdminClient().rpc("payment_account_credentials", {
    p_tenant_id: tenantId,
  });
  if (error) throw toAppErrorFromDatabase(error);
  const parsed = credentialsSchema.safeParse(data);
  if (!parsed.success) return null;
  return getCollectionAccount({ keyId: parsed.data.key_id, keySecret: parsed.data.key_secret });
}

/** A deposit as the database gives it in a booking (portal_booking_result). */
export interface DepositJson {
  id: string;
  amount: number | string;
  currency: string;
  status: string;
  expires_at: string;
  order_id: string | null;
  /** Task 10.7: null until it is refunded. */
  refund_amount?: number | string | null;
  refund_reason?: string | null;
}

export const toBookingDeposit = (d: DepositJson): BookingDeposit => ({
  id: d.id,
  amount: Number(d.amount),
  currency: d.currency,
  status: d.status as DepositStatus,
  expiresAt: d.expires_at,
  ...(d.refund_amount == null
    ? {}
    : {
        refundAmount: Number(d.refund_amount),
        refundReason: (d.refund_reason ?? null) as BookingDeposit["refundReason"],
      }),
});

const minor = (amount: number | string) => Math.round(Number(amount) * 100);

/**
 * What Razorpay Checkout opens with for a pending deposit: its order, made
 * once (set_deposit_order keeps the first). Null when it isn't pending or too
 * little time is left. When the order can't be made, the hold is released
 * (the booking is cancelled) and CONFLICT thrown: the customer books again.
 */
export async function depositCheckout(
  tenantId: string,
  deposit: DepositJson,
  booking: { businessName: string; serviceName: string },
  now: Date = new Date(),
): Promise<DepositCheckout | null> {
  if (deposit.status !== "pending") return null;
  const secondsLeft = Math.floor((Date.parse(deposit.expires_at) - now.getTime()) / 1000);
  if (secondsLeft < MIN_CHECKOUT_SECONDS) return null;

  let account: CollectionAccount | null = null;
  let orderId = deposit.order_id;
  try {
    account = await collectionAccountFor(tenantId);
    if (!account) throw new Error("no payment account connected");
    orderId ??= await createOrder(account, deposit);
  } catch (cause) {
    logger.warn("deposit checkout not ready", {
      tenant_id: tenantId,
      deposit_id: deposit.id,
      error: cause instanceof Error ? cause.message : String(cause),
      provider_status: cause instanceof PaymentProviderError ? cause.status : undefined,
    });
    // The order exists: paying stays possible, the next check tries again.
    if (deposit.order_id) return null;
    await releaseDeposit(deposit.id);
    throw new AppError("CONFLICT", { message: PAYMENT_UNAVAILABLE, cause });
  }
  // No longer pending (the job expired it meanwhile).
  if (!orderId) return null;

  return {
    keyId: account.publicKey,
    orderId,
    amountMinor: minor(deposit.amount),
    currency: deposit.currency,
    businessName: booking.businessName,
    description: `Deposit for ${booking.serviceName}`,
    timeoutSeconds: secondsLeft - CHECKOUT_MARGIN_SECONDS,
  };
}

/** The order in effect once saved (the first one); null when no longer pending. */
async function createOrder(
  account: CollectionAccount,
  deposit: DepositJson,
): Promise<string | null> {
  const order = await account.createOrder({
    amountMinor: minor(deposit.amount),
    currency: deposit.currency,
    receipt: deposit.id,
    notes: { deposit_id: deposit.id },
  });
  const { data, error } = await getSupabaseAdminClient().rpc("set_deposit_order", {
    p_deposit_id: deposit.id,
    p_order_id: order.id,
  });
  if (error) throw toAppErrorFromDatabase(error);
  return data;
}

async function releaseDeposit(depositId: string): Promise<void> {
  const { error } = await getSupabaseAdminClient().rpc("release_deposit", {
    p_deposit_id: depositId,
  });
  if (error) {
    logger.warn("deposit hold not released", { deposit_id: depositId, error: error.message });
  }
}

/** What a check found: the deposit's status after it. */
export type SettleOutcome = DepositStatus;

interface DepositRef {
  id: string;
  tenantId: string;
  orderId: string | null;
  /** As last read: refunded payments matter only before it is paid. */
  status: string;
}

async function settle(depositId: string, payment: ProviderPayment | null): Promise<string> {
  const { data, error } = await getSupabaseAdminClient().rpc("settle_deposit", {
    p_deposit_id: depositId,
    p_payment: payment
      ? {
          id: payment.id,
          amount_minor: payment.amountMinor,
          currency: payment.currency,
          method: payment.method,
        }
      : null,
  });
  if (error) throw toAppErrorFromDatabase(error);
  return data;
}

/** Refunds a payment that shouldn't have been taken, in full and only once. */
async function refundOnce(
  account: CollectionAccount,
  deposit: DepositRef,
  payment: ProviderPayment,
  reason: string,
): Promise<void> {
  const existing = (await account.listRefunds(payment.id)).find((r) => r.status !== "failed");
  const refund =
    existing ??
    (payment.status === "captured"
      ? await account.refund(payment.id, { notes: { deposit_id: deposit.id, reason } })
      : null);
  if (!refund) return;
  const { error } = await getSupabaseAdminClient().rpc("record_deposit_refund", {
    p_deposit_id: deposit.id,
    p_payment_id: payment.id,
    p_refund_id: refund.id,
  });
  if (error) throw toAppErrorFromDatabase(error);
  logger.info("deposit payment refunded", {
    tenant_id: deposit.tenantId,
    deposit_id: deposit.id,
    payment_id: payment.id,
    refund_id: refund.id,
    reason,
  });
}

/**
 * Asks Razorpay about the deposit's order and records what it says. Without
 * an account (disconnected) or an order, only the time is checked. Razorpay's
 * failures throw PaymentProviderError; nothing is half done (each step is
 * idempotent and the next check carries on).
 */
export async function settleDeposit(
  deposit: DepositRef,
  account: CollectionAccount | null,
): Promise<SettleOutcome> {
  if (!account || !deposit.orderId) return (await settle(deposit.id, null)) as SettleOutcome;

  const unpaid = deposit.status === "pending" || deposit.status === "expired";
  const payments = (await account.listOrderPayments(deposit.orderId))
    .filter(
      (p) =>
        p.status === "captured" || p.status === "authorized" || (p.status === "refunded" && unpaid),
    )
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  let paid = false;
  for (const found of payments) {
    // An account that doesn't capture on its own: capture it, as the order
    // is the deposit's amount. Refunded below if it isn't wanted.
    const payment =
      found.status === "authorized"
        ? await account.capturePayment(found.id, found.amountMinor, found.currency)
        : found;
    const result = await settle(deposit.id, payment);
    if (result === "paid") paid = true;
    if (result === "late" || result === "duplicate" || result === "mismatch") {
      await refundOnce(account, deposit, payment, result);
    }
  }
  return paid ? "paid" : ((await settle(deposit.id, null)) as SettleOutcome);
}

const sweepSchema = z.array(
  z.object({
    id: z.string(),
    tenant_id: z.string(),
    order_id: z.string().nullable(),
    status: z.string(),
  }),
);

export interface DepositSweep {
  checked: number;
  paid: number;
  expired: number;
  /** Payments refunded (late ones) and refunds made under the booking rules. */
  refunded: number;
  failed: number;
}

/**
 * The deposit job: deposits_to_check, each asked about (one account per
 * business). A failure is logged and left to the next run.
 */
export async function runDepositSweep(limit = DEPOSIT_SWEEP_LIMIT): Promise<DepositSweep> {
  const { data, error } = await getSupabaseAdminClient().rpc("deposits_to_check", {
    p_limit: limit,
  });
  if (error) throw toAppErrorFromDatabase(error);
  const due = sweepSchema.parse(data ?? []);

  const run: DepositSweep = { checked: 0, paid: 0, expired: 0, refunded: 0, failed: 0 };
  const accounts = new Map<string, Promise<CollectionAccount | null>>();
  for (const d of due) {
    run.checked += 1;
    try {
      if (!accounts.has(d.tenant_id)) accounts.set(d.tenant_id, collectionAccountFor(d.tenant_id));
      const account = await (accounts.get(d.tenant_id) as Promise<CollectionAccount | null>);
      const outcome = await settleDeposit(
        { id: d.id, tenantId: d.tenant_id, orderId: d.order_id, status: d.status },
        account,
      );
      if (outcome === d.status) continue;
      if (outcome === "paid") run.paid += 1;
      else if (outcome === "expired") run.expired += 1;
      else if (outcome === "refunded") run.refunded += 1;
    } catch (cause) {
      run.failed += 1;
      accounts.delete(d.tenant_id);
      logger.warn("deposit not checked", {
        tenant_id: d.tenant_id,
        deposit_id: d.id,
        error: cause instanceof Error ? cause.message : String(cause),
        provider_status: cause instanceof PaymentProviderError ? cause.status : undefined,
      });
    }
  }
  await makeDueRefunds(
    await dueRefunds({ p_limit: limit }),
    run,
    (tenantId) => {
      if (!accounts.has(tenantId)) accounts.set(tenantId, collectionAccountFor(tenantId));
      return accounts.get(tenantId) as Promise<CollectionAccount | null>;
    },
    (tenantId) => accounts.delete(tenantId),
  );
  if (run.checked + run.refunded + run.failed > 0) logger.info("deposit check run", { ...run });
  return run;
}

const refundsSchema = z.array(
  z.object({
    id: z.string(),
    tenant_id: z.string(),
    payment_id: z.string(),
    amount: z.union([z.number(), z.string()]),
    currency: z.string(),
    reason: z.string(),
  }),
);
type DueRefund = z.infer<typeof refundsSchema>[number];

async function dueRefunds(args: {
  p_limit?: number;
  p_tenant_id?: string;
  p_appointment_id?: string;
}): Promise<DueRefund[]> {
  const { data, error } = await getSupabaseAdminClient().rpc("deposit_refunds_due", args);
  if (error) throw toAppErrorFromDatabase(error);
  return refundsSchema.parse(data ?? []);
}

/** Makes one refund the booking rules call for, once: one Razorpay has already is reused. */
async function makeRefund(account: CollectionAccount, due: DueRefund): Promise<void> {
  const existing = (await account.listRefunds(due.payment_id)).find((r) => r.status !== "failed");
  const refund =
    existing ??
    (await account.refund(due.payment_id, {
      amountMinor: minor(due.amount),
      notes: { deposit_id: due.id, reason: due.reason },
    }));
  const { error } = await getSupabaseAdminClient().rpc("record_deposit_refund", {
    p_deposit_id: due.id,
    p_payment_id: due.payment_id,
    p_refund_id: refund.id,
  });
  if (error) throw toAppErrorFromDatabase(error);
  logger.info("deposit refunded", {
    tenant_id: due.tenant_id,
    deposit_id: due.id,
    payment_id: due.payment_id,
    refund_id: refund.id,
    reason: due.reason,
  });
}

async function makeDueRefunds(
  due: DueRefund[],
  run: Pick<DepositSweep, "refunded" | "failed">,
  accountFor: (tenantId: string) => Promise<CollectionAccount | null>,
  onFailure: (tenantId: string) => void = () => {},
): Promise<void> {
  for (const d of due) {
    try {
      const account = await accountFor(d.tenant_id);
      if (!account) throw new Error("no payment account connected");
      await makeRefund(account, d);
      run.refunded += 1;
    } catch (cause) {
      run.failed += 1;
      onFailure(d.tenant_id);
      logger.warn("deposit refund not made", {
        tenant_id: d.tenant_id,
        deposit_id: d.id,
        error: cause instanceof Error ? cause.message : String(cause),
        provider_status: cause instanceof PaymentProviderError ? cause.status : undefined,
      });
    }
  }
}

/**
 * Makes the refund the booking rules gave when this booking was cancelled or
 * marked a no-show, straight away. Never throws: what fails is logged and the
 * deposit job tries again. Whether a refund was made.
 */
export async function refundEndedBooking(
  tenantId: string,
  appointmentId: string,
): Promise<boolean> {
  const run = { refunded: 0, failed: 0 };
  try {
    const due = await dueRefunds({ p_tenant_id: tenantId, p_appointment_id: appointmentId });
    if (due.length > 0) await makeDueRefunds(due, run, collectionAccountFor);
  } catch (cause) {
    logger.warn("deposit refund not made", {
      tenant_id: tenantId,
      appointment_id: appointmentId,
      error: cause instanceof Error ? cause.message : String(cause),
    });
  }
  return run.refunded > 0;
}
