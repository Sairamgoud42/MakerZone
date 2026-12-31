/**
 * The public booking portal (Task 7.11), server side. Callers are anonymous
 * customers on a business's own site, so these run with the service role:
 * portal_business / portal_slots / portal_book are executable by it only,
 * which keeps the CAPTCHA and the rate limits here from being skipped through
 * the Data API. The business is the one the proxy resolved from the host,
 * never one named in the request.
 *
 * Where the business asks for a deposit (Task 10.6), a booking comes back
 * with what Razorpay Checkout opens with, and the page asks here once paid
 * (checkDeposit: the answer comes from Razorpay, see ./deposits).
 *
 * Rate limits (fixed windows; an IP address counts per business):
 *   reading (offer, free times)   300 per IP per 10 minutes
 *   booking                       10 per IP per hour · 5 per phone number per day
 *                                 · 60 per business per hour
 *   checking a deposit            120 per IP per 10 minutes · 30 per booking per 10 minutes
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordBookingMarketingConsent } from "@/modules/privacy/server";
import { verifyCaptcha } from "@/services/captcha";
import { takeRateLimits, type RateLimit } from "@/services/rate-limit";

import type {
  PortalBooking,
  PortalBookingInput,
  PortalBusiness,
  PortalSlot,
  PortalSlotsQuery,
} from "../portal";
import {
  collectionAccountFor,
  depositCheckout,
  settleDeposit,
  toBookingDeposit,
  type DepositJson,
} from "./deposits";
import { appointmentsError } from "./errors";

/** Who is asking (the client IP, from the platform's headers). */
export interface PortalCaller {
  ip?: string;
}

const CLOSED = "Online booking is not available here.";

const portalError = (error: Parameters<typeof appointmentsError>[0]) =>
  appointmentsError(error, {
    codes: {
      P0002: (e) => new AppError("NOT_FOUND", { message: CLOSED, cause: e }),
      MZ022: (e) =>
        new AppError("SLOT_UNAVAILABLE", {
          message: "That time has just been taken. Please choose another time.",
          cause: e,
        }),
      "23P01": (e) =>
        new AppError("SLOT_UNAVAILABLE", {
          message: "That time has just been taken. Please choose another time.",
          cause: e,
        }),
      // The plan's customers or appointments are used up: the business's
      // business, not the customer's.
      MZ016: (e) =>
        new AppError("QUOTA_EXCEEDED", {
          message: "This business can't take online bookings right now. Please call them instead.",
          cause: e,
        }),
      MZ005: (e) => new AppError("NOT_FOUND", { message: CLOSED, cause: e }),
    },
  });

const readLimits = (tenantId: string, caller: PortalCaller): RateLimit[] =>
  caller.ip
    ? [{ bucket: "portal.read.ip", key: `${tenantId}:${caller.ip}`, windowSeconds: 600, max: 300 }]
    : [];

interface BusinessJson {
  name: string;
  currency: string;
  branches: {
    id: string;
    name: string;
    address: Record<string, unknown> | null;
    phone: string | null;
    time_zone: string;
    deposit?: {
      type: "fixed" | "percent";
      value: number | string;
      refunds?: {
        cancel_cutoff_hours: number;
        cancel: number;
        late_cancel: number;
        no_show: number;
      };
    } | null;
    services: {
      id: string;
      name: string;
      description: string | null;
      category: string | null;
      duration_min: number;
      price: number | string;
      staff: { id: string; name: string }[];
    }[];
  }[];
}

/** What can be booked where; null when the business doesn't take online bookings. */
export async function getPortalBusiness(
  tenantId: string,
  caller: PortalCaller,
): Promise<PortalBusiness | null> {
  await takeRateLimits(readLimits(tenantId, caller));
  const { data, error } = await getSupabaseAdminClient().rpc("portal_business", {
    p_tenant_id: tenantId,
  });
  if (error) throw portalError(error);
  const business = data as unknown as BusinessJson | null;
  if (!business || business.branches.length === 0) return null;
  return {
    name: business.name,
    currency: business.currency,
    branches: business.branches.map((b) => ({
      id: b.id,
      name: b.name,
      address: b.address ?? {},
      phone: b.phone,
      timeZone: b.time_zone,
      deposit: b.deposit
        ? {
            type: b.deposit.type,
            value: Number(b.deposit.value),
            ...(b.deposit.refunds
              ? {
                  refunds: {
                    cancelCutoffHours: b.deposit.refunds.cancel_cutoff_hours,
                    cancelPercent: b.deposit.refunds.cancel,
                    lateCancelPercent: b.deposit.refunds.late_cancel,
                    noShowPercent: b.deposit.refunds.no_show,
                  },
                }
              : {}),
          }
        : null,
      services: b.services.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        category: s.category,
        durationMin: s.duration_min,
        price: Number(s.price),
        staff: s.staff,
      })),
    })),
  };
}

/** Free start times on a date at a branch, as customers can book them. */
export async function findPortalSlots(
  tenantId: string,
  query: PortalSlotsQuery,
  caller: PortalCaller,
): Promise<PortalSlot[]> {
  await takeRateLimits(readLimits(tenantId, caller));
  const { data, error } = await getSupabaseAdminClient().rpc("portal_slots", {
    p_tenant_id: tenantId,
    p_branch_id: query.branchId,
    p_service_id: query.serviceId,
    p_date: query.date,
    p_staff_id: query.staffId,
  });
  if (error) throw portalError(error);
  return ((data ?? []) as unknown as { start_at: string; local_start: string }[]).map((s) => ({
    startAt: s.start_at,
    localStart: s.local_start,
  }));
}

/** Books one service for a customer (rate limits, then the CAPTCHA, then the database). */
export async function bookOnline(
  tenantId: string,
  input: PortalBookingInput,
  caller: PortalCaller,
): Promise<PortalBooking> {
  await takeRateLimits([
    ...(caller.ip
      ? [
          {
            bucket: "portal.book.ip",
            key: `${tenantId}:${caller.ip}`,
            windowSeconds: 3600,
            max: 10,
          },
        ]
      : []),
    {
      bucket: "portal.book.phone",
      key: `${tenantId}:${input.phone}`,
      windowSeconds: 86400,
      max: 5,
    },
    { bucket: "portal.book.business", key: tenantId, windowSeconds: 3600, max: 60 },
  ]);
  await verifyCaptcha(input.captchaToken, caller.ip);

  const { data, error } = await getSupabaseAdminClient().rpc("portal_book", {
    p_tenant_id: tenantId,
    p_booking: {
      branch_id: input.branchId,
      service_id: input.serviceId,
      staff_id: input.staffId ?? null,
      start_at: input.startAt,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      notes: input.notes ?? null,
      idempotency_key: input.idempotencyKey ?? null,
    },
    p_ip: caller.ip,
  });
  if (error) throw portalError(error);
  const r = data as unknown as BookingJson;
  if (input.marketingConsent === true) {
    // Best effort: the booking stands either way.
    await recordBookingMarketingConsent(tenantId, r.id).catch((err: unknown) =>
      logger.warn("booking marketing consent not recorded", { err, tenantId }),
    );
  }
  // The same booking again (its idempotency key), no longer held: book anew.
  if (r.status === "cancelled" && r.deposit && r.deposit.status !== "paid") {
    throw new AppError("CONFLICT", {
      message: "That booking wasn't kept, as its deposit wasn't paid in time. Please book again.",
    });
  }
  return withCheckout(tenantId, r);
}

/** A booking as the database gives it (portal_booking_result). */
interface BookingJson {
  id: string;
  status: string;
  start_at: string;
  end_at: string;
  local_start: string;
  staff_name: string | null;
  business_name: string | null;
  service_name: string | null;
  deposit: DepositJson | null;
}

const toPortalBooking = (r: BookingJson): Omit<PortalBooking, "checkout"> => ({
  id: r.id,
  status: r.status,
  startAt: r.start_at,
  endAt: r.end_at,
  localStart: r.local_start,
  staffName: r.staff_name,
  deposit: r.deposit ? toBookingDeposit(r.deposit) : null,
});

async function withCheckout(tenantId: string, r: BookingJson): Promise<PortalBooking> {
  const checkout =
    r.deposit && r.status !== "cancelled"
      ? await depositCheckout(tenantId, r.deposit, {
          businessName: r.business_name ?? "",
          serviceName: r.service_name ?? "your booking",
        })
      : null;
  return { ...toPortalBooking(r), checkout };
}

async function readBooking(tenantId: string, bookingId: string): Promise<BookingJson> {
  const { data, error } = await getSupabaseAdminClient().rpc("portal_booking", {
    p_tenant_id: tenantId,
    p_appointment_id: bookingId,
  });
  if (error) {
    throw appointmentsError(error, {
      codes: {
        P0002: (e) => new AppError("NOT_FOUND", { message: "Booking not found.", cause: e }),
      },
    });
  }
  return data as unknown as BookingJson;
}

/** How long after its time to pay a deposit is still asked about. */
const LATE_PAYMENT_HOURS = 24;

/**
 * After Checkout (or to see whether it was paid): asks Razorpay about the
 * booking's deposit and gives the booking as it now is. Razorpay failing
 * isn't the customer's: the booking comes back as it was, still to check.
 */
export async function checkDeposit(
  tenantId: string,
  bookingId: string,
  caller: PortalCaller,
): Promise<PortalBooking> {
  await takeRateLimits([
    ...(caller.ip
      ? [
          {
            bucket: "portal.deposit.ip",
            key: `${tenantId}:${caller.ip}`,
            windowSeconds: 600,
            max: 120,
          },
        ]
      : []),
    {
      bucket: "portal.deposit.booking",
      key: `${tenantId}:${bookingId}`,
      windowSeconds: 600,
      max: 30,
    },
  ]);
  let booking = await readBooking(tenantId, bookingId);
  const deposit = booking.deposit;
  if (
    deposit?.order_id &&
    deposit.status !== "refunding" &&
    deposit.status !== "refunded" &&
    Date.parse(deposit.expires_at) > Date.now() - LATE_PAYMENT_HOURS * 3_600_000
  ) {
    try {
      await settleDeposit(
        { id: deposit.id, tenantId, orderId: deposit.order_id, status: deposit.status },
        await collectionAccountFor(tenantId),
      );
      booking = await readBooking(tenantId, bookingId);
    } catch (cause) {
      logger.warn("deposit not checked", {
        tenant_id: tenantId,
        deposit_id: deposit.id,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }
  return withCheckout(tenantId, booking);
}
