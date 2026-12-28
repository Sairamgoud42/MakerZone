/**
 * The customer portal (FR-APT-14, Task 10.8): a customer signs in on the
 * business's own site with the phone number they booked with (a 6-digit
 * code), sees their bookings and cancels one online until the booking rules'
 * cut-off. Client-safe.
 *
 * Customers are not team members: no account, no workspace. The session is a
 * cookie on the business's host only (each business is its own sign-in).
 */
import { z } from "zod";

import { normalisePhone } from "@/modules/customers";

import type { DepositStatus, RefundReason } from "./deposits";

/** The session cookie on the business's host (httpOnly; 30 days). */
export const CUSTOMER_SESSION_COOKIE = "mz_customer";
export const CUSTOMER_SESSION_DAYS = 30;
/** How long a code works for, in minutes (the database's rule). */
export const CUSTOMER_CODE_MINUTES = 10;

const phone = z.string({ error: "Enter your phone number." }).transform((value, ctx) => {
  const e164 = normalisePhone(value);
  if (!e164) {
    ctx.addIssue({
      code: "custom",
      message: "Enter a valid phone number, e.g. 98765 43210 or +44 20 7946 0958.",
    });
    return z.NEVER;
  }
  return e164;
});

/** POST /api/public/customer/otp/send. */
export const customerCodeRequestSchema = z
  .object({ phone, captchaToken: z.string().max(2048).optional() })
  .strict();
export type CustomerCodeRequest = z.infer<typeof customerCodeRequestSchema>;

/** POST /api/public/customer/otp/verify. */
export const customerCodeVerifySchema = z
  .object({
    phone,
    code: z
      .string({ error: "Enter the code." })
      .trim()
      .regex(/^[0-9]{6}$/, { error: "Enter the 6-digit code." }),
  })
  .strict();
export type CustomerCodeVerify = z.infer<typeof customerCodeVerifySchema>;

/** POST /api/public/me/bookings/{id}/cancel. */
export const customerCancelSchema = z
  .object({
    reason: z
      .string({ error: "Use text for the reason." })
      .trim()
      .max(500, { error: "Use up to 500 characters." })
      .optional(),
  })
  .strict();
export type CustomerCancelInput = z.infer<typeof customerCancelSchema>;

/** Who is signed in. */
export interface CustomerSession {
  customerId: string;
  name: string;
  phone: string | null;
  email: string | null;
}

/** Why a booking can't be cancelled online now. */
export type CancelBlock = "status" | "past" | "late";

/** A booking as its customer sees it. */
export interface CustomerBooking {
  id: string;
  status: string;
  startAt: string;
  endAt: string;
  /** "YYYY-MM-DDTHH:MM:SS" at the branch. */
  localStart: string;
  branchName: string;
  branchPhone: string | null;
  staffName: string | null;
  services: string;
  total: number;
  currency: string;
  deposit: {
    amount: number;
    currency: string;
    status: DepositStatus;
    refundAmount: number | null;
    refundReason: RefundReason | null;
  } | null;
  cancel: {
    allowed: boolean;
    /** The cut-off: online until then. */
    until: string;
    /** What of a paid deposit comes back if cancelled now (null: none paid). */
    refund: number | null;
    reason: CancelBlock | null;
  };
}

/** Upcoming first (soonest first), then the rest (latest first). */
export function splitBookings(
  bookings: readonly CustomerBooking[],
  now: Date = new Date(),
): { upcoming: CustomerBooking[]; past: CustomerBooking[] } {
  const live = (b: CustomerBooking) =>
    new Date(b.endAt) > now &&
    ["booked", "confirmed", "checked_in", "in_progress"].includes(b.status);
  return {
    upcoming: bookings.filter(live).sort((a, b) => a.startAt.localeCompare(b.startAt)),
    past: bookings.filter((b) => !live(b)).sort((a, b) => b.startAt.localeCompare(a.startAt)),
  };
}

/** Why the cancel button isn't there, for an upcoming booking. */
export function cancelBlockedText(booking: CustomerBooking): string | null {
  if (booking.cancel.allowed || booking.cancel.reason !== "late") return null;
  return booking.branchPhone
    ? `It's too late to cancel online. To cancel or change it, call ${booking.branchName} on ${booking.branchPhone}.`
    : `It's too late to cancel online. To cancel or change it, please contact ${booking.branchName}.`;
}
