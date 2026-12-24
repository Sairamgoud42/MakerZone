/**
 * The customer portal (Task 10.8), server side: signing in by a code to the
 * phone number a customer booked with, their bookings, cancelling online.
 * Callers are customers on a business's own site, so these run with the
 * service role (customer_* are executable by it only): the CAPTCHA and the
 * rate limits here can't be skipped through the Data API. The business is the
 * one the proxy resolved from the host; the customer is the session cookie's.
 *
 * The code goes by SMS, else WhatsApp, else email (see the migration), and
 * only to a customer's number; any other number gets the same answer.
 *
 * Rate limits (fixed windows; an IP address counts per business):
 *   asking for a code   10 per IP per hour · 100 per business per hour
 *                       (and 5 per number per hour, in the database)
 *   typing a code       30 per IP per 10 minutes (and 5 tries per code)
 *   my bookings         120 per IP per 10 minutes
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { dispatchSoon } from "@/modules/notifications/server";
import { verifyCaptcha } from "@/services/captcha";
import { takeRateLimits, type RateLimit } from "@/services/rate-limit";

import type {
  CancelBlock,
  CustomerBooking,
  CustomerCancelInput,
  CustomerCodeRequest,
  CustomerCodeVerify,
  CustomerSession,
} from "../customer-portal";
import type { DepositStatus, RefundReason } from "../deposits";
import { type CustomerCaller, customerToken, siteTenantId } from "./customer-session";
import { refundEndedBooking } from "./deposits";
import { appointmentsError, sentence } from "./errors";

const CLOSED = "Online booking is not available here.";

const portalError = (error: Parameters<typeof appointmentsError>[0]) =>
  appointmentsError(error, {
    codes: {
      P0002: (e) =>
        new AppError("NOT_FOUND", {
          message: /booking not found/.test(e.message) ? "Booking not found." : CLOSED,
          cause: e,
        }),
      MZ025: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
    },
  });

const ipLimit = (
  bucket: string,
  tenantId: string,
  caller: CustomerCaller,
  windowSeconds: number,
  max: number,
): RateLimit[] =>
  caller.ip ? [{ bucket, key: `${tenantId}:${caller.ip}`, windowSeconds, max }] : [];

/**
 * Sends a code to the number if it is a customer's here. The answer is the
 * same either way; too many codes for the number is RATE_LIMITED.
 */
export async function sendCustomerCode(
  tenantId: string,
  input: CustomerCodeRequest,
  caller: CustomerCaller,
): Promise<void> {
  await takeRateLimits([
    ...ipLimit("portal.code.ip", tenantId, caller, 3600, 10),
    { bucket: "portal.code.business", key: tenantId, windowSeconds: 3600, max: 100 },
  ]);
  await verifyCaptcha(input.captchaToken, caller.ip);

  const { data, error } = await getSupabaseAdminClient().rpc("customer_login_start", {
    p_tenant_id: tenantId,
    p_phone: input.phone,
  });
  if (error) throw portalError(error);
  const r = data as unknown as { sent: boolean; reason?: string };
  if (r.reason === "too_many") {
    throw new AppError("RATE_LIMITED", {
      message: "Too many codes for this number. Please try again in an hour.",
      details: { retryAfterSeconds: 3600 },
    });
  }
  if (r.sent) dispatchSoon();
}

/** The code typed: a new session's token (for the cookie) and when it ends. */
export async function verifyCustomerCode(
  tenantId: string,
  input: CustomerCodeVerify,
  caller: CustomerCaller,
): Promise<{ token: string; expiresAt: string }> {
  await takeRateLimits(ipLimit("portal.verify.ip", tenantId, caller, 600, 30));
  const { data, error } = await getSupabaseAdminClient().rpc("customer_login_verify", {
    p_tenant_id: tenantId,
    p_phone: input.phone,
    p_code: input.code,
    p_ip: caller.ip,
    p_user_agent: caller.userAgent,
  });
  if (error) throw portalError(error);
  const r = data as unknown as { ok: boolean; token?: string; expires_at?: string };
  if (!r.ok || !r.token || !r.expires_at) {
    throw new AppError("VALIDATION_FAILED", {
      message: "That code isn't right, or it has expired. Check it, or ask for a new one.",
      details: { issues: [{ path: "code", message: "That code isn't right, or it has expired." }] },
    });
  }
  return { token: r.token, expiresAt: r.expires_at };
}

/** The signed-in customer, or null (no cookie, ended, or the portal closed). */
export async function customerFromSession(
  tenantId: string,
  token: string | undefined,
): Promise<CustomerSession | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const { data, error } = await getSupabaseAdminClient().rpc("customer_session", {
    p_tenant_id: tenantId,
    p_token: token,
  });
  if (error) throw portalError(error);
  if (!data) return null;
  const r = data as unknown as {
    customer_id: string;
    name: string;
    phone: string | null;
    email: string | null;
  };
  return { customerId: r.customer_id, name: r.name, phone: r.phone, email: r.email };
}

/** The signed-in customer of this business; UNAUTHENTICATED without one. */
export async function requireCustomer(
  request: Request,
): Promise<{ tenantId: string; customer: CustomerSession }> {
  const tenantId = siteTenantId(request);
  const customer = await customerFromSession(tenantId, customerToken(request));
  if (!customer) {
    throw new AppError("UNAUTHENTICATED", {
      message: "Sign in with your phone number to see your bookings.",
    });
  }
  return { tenantId, customer };
}

/** Signing out: the session ends (nothing to do without one). */
export async function signOutCustomer(tenantId: string, token: string | undefined): Promise<void> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return;
  const { error } = await getSupabaseAdminClient().rpc("customer_logout", {
    p_tenant_id: tenantId,
    p_token: token,
  });
  if (error) throw portalError(error);
}

/** A booking as customer_booking gives it. */
interface BookingJson {
  id: string;
  status: string;
  start_at: string;
  end_at: string;
  local_start: string;
  branch_name: string;
  branch_phone: string | null;
  staff_name: string | null;
  services: string | null;
  total: number | string;
  currency: string;
  deposit: {
    amount: number | string;
    currency: string;
    status: DepositStatus;
    refund_amount: number | string | null;
    refund_reason: RefundReason | null;
  } | null;
  cancel: {
    allowed: boolean;
    until: string;
    refund: number | string | null;
    reason: CancelBlock | null;
  };
}

const money = (v: number | string | null | undefined) =>
  v === null || v === undefined ? null : Number(v);

export function toCustomerBooking(r: BookingJson): CustomerBooking {
  return {
    id: r.id,
    status: r.status,
    startAt: r.start_at,
    endAt: r.end_at,
    localStart: r.local_start,
    branchName: r.branch_name,
    branchPhone: r.branch_phone?.trim() || null,
    staffName: r.staff_name,
    services: r.services ?? "",
    total: Number(r.total),
    currency: r.currency,
    deposit: r.deposit
      ? {
          amount: Number(r.deposit.amount),
          currency: r.deposit.currency,
          status: r.deposit.status,
          refundAmount: money(r.deposit.refund_amount),
          refundReason: r.deposit.refund_reason,
        }
      : null,
    cancel: {
      allowed: r.cancel.allowed,
      until: r.cancel.until,
      refund: money(r.cancel.refund),
      reason: r.cancel.reason,
    },
  };
}

/** The customer's bookings from a year back (latest 50), newest first. */
export async function listCustomerBookings(
  tenantId: string,
  customerId: string,
  caller: CustomerCaller,
): Promise<CustomerBooking[]> {
  await takeRateLimits(ipLimit("portal.me.ip", tenantId, caller, 600, 120));
  const { data, error } = await getSupabaseAdminClient().rpc("customer_bookings", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
  });
  if (error) throw portalError(error);
  return (data as unknown as BookingJson[]).map(toCustomerBooking);
}

/**
 * Cancels one of the customer's bookings, until the cut-off (CONFLICT after
 * it). A paid deposit is refunded as the booking rules say, right away when
 * Razorpay answers (else the sweep retries it).
 */
export async function cancelCustomerBooking(
  tenantId: string,
  customerId: string,
  appointmentId: string,
  input: CustomerCancelInput,
  caller: CustomerCaller,
): Promise<CustomerBooking> {
  await takeRateLimits(ipLimit("portal.me.ip", tenantId, caller, 600, 120));
  const { data, error } = await getSupabaseAdminClient().rpc("customer_cancel_booking", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_appointment_id: appointmentId,
    p_reason: input.reason || undefined,
  });
  if (error) throw portalError(error);
  let booking = toCustomerBooking(data as unknown as BookingJson);
  dispatchSoon();
  if (
    booking.deposit?.status === "refunding" &&
    (await refundEndedBooking(tenantId, appointmentId))
  ) {
    const again = await listCustomerBookings(tenantId, customerId, {}).catch((err: unknown) => {
      logger.warn("customer booking re-read failed", { err, appointmentId });
      return [];
    });
    booking = again.find((b) => b.id === appointmentId) ?? booking;
  }
  return booking;
}
