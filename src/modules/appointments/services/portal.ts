/**
 * The public booking portal (Task 7.11), server side. Callers are anonymous
 * customers on a business's own site, so these run with the service role:
 * portal_business / portal_slots / portal_book are executable by it only,
 * which keeps the CAPTCHA and the rate limits here from being skipped through
 * the Data API. The business is the one the proxy resolved from the host,
 * never one named in the request.
 *
 * Rate limits (fixed windows; an IP address counts per business):
 *   reading (offer, free times)   300 per IP per 10 minutes
 *   booking                       10 per IP per hour · 5 per phone number per day
 *                                 · 60 per business per hour
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { verifyCaptcha } from "@/services/captcha";
import { takeRateLimits, type RateLimit } from "@/services/rate-limit";

import type {
  PortalBooking,
  PortalBookingInput,
  PortalBusiness,
  PortalSlot,
  PortalSlotsQuery,
} from "../portal";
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
  const r = data as unknown as {
    id: string;
    status: string;
    start_at: string;
    end_at: string;
    local_start: string;
    staff_name: string | null;
  };
  return {
    id: r.id,
    status: r.status,
    startAt: r.start_at,
    endAt: r.end_at,
    localStart: r.local_start,
    staffName: r.staff_name,
  };
}
