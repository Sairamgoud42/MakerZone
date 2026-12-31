/**
 * The public booking portal (FR-APT-13, Task 7.11): what a customer sees and
 * sends on the business's own site. Client-safe. No account: the customer
 * gives a name and phone number (email optional); the booking arrives as
 * "booked" (online) and the business confirms it. Where the business asks for
 * a deposit (Task 10.6), it is paid right after booking. The database checks
 * every rule again (portal_book).
 */
import { z } from "zod";

import { normalisePhone } from "@/modules/customers";

import type { BookingDeposit, DepositCheckout, DepositRule } from "./deposits";
import { isoDate } from "./schedule";

export interface PortalStaff {
  id: string;
  name: string;
}

export interface PortalService {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  durationMin: number;
  /** The branch's price (a staff member's own price may differ). */
  price: number;
  /** Who can be chosen; empty choice: anyone. */
  staff: PortalStaff[];
}

export interface PortalBranch {
  id: string;
  name: string;
  address: Record<string, unknown>;
  phone: string | null;
  timeZone: string;
  services: PortalService[];
  /** The deposit bookings here pay (Task 10.6); null: none. */
  deposit: DepositRule | null;
}

/** What the portal offers: branches with online booking on and something to book. */
export interface PortalBusiness {
  name: string;
  currency: string;
  branches: PortalBranch[];
}

/** A free start time (someone, or the chosen staff member, is free then). */
export interface PortalSlot {
  startAt: string;
  /** Wall-clock time at the branch: "2027-01-04T09:30:00". */
  localStart: string;
}

/** The booking made (or found again, for a repeated idempotency key). */
export interface PortalBooking {
  id: string;
  status: string;
  startAt: string;
  endAt: string;
  localStart: string;
  staffName: string | null;
  /** Its deposit (Task 10.6); null: none. */
  deposit: BookingDeposit | null;
  /** While the deposit is pending: what Razorpay Checkout opens with. */
  checkout: DepositCheckout | null;
}

/** "2030-01-07T14:30:00" (wall clock at the branch) → "2:30 PM". */
export function formatSlotTime(localStart: string): string {
  const hour = Number(localStart.slice(11, 13));
  const minute = localStart.slice(14, 16);
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
}

/** "2030-01-07" → "Monday, 7 January 2030". */
export function formatBookingDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** GET /api/public/booking/slots. */
export const portalSlotsQuerySchema = z.object({
  branchId: z.uuid({ error: "Choose a branch." }),
  serviceId: z.uuid({ error: "Choose a service." }),
  date: isoDate,
  /** Missing: anyone. */
  staffId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a staff member." }).optional()),
});
export type PortalSlotsQuery = z.infer<typeof portalSlotsQuerySchema>;

/** POST /api/public/booking. */
export const portalBookingSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    serviceId: z.uuid({ error: "Choose a service." }),
    /** Missing or null: anyone free then. */
    staffId: z.uuid({ error: "Choose a staff member." }).nullish(),
    /** One of the slots' startAt values. */
    startAt: z.iso.datetime({ offset: true, error: "Choose a time." }),
    name: z
      .string({ error: "Enter your name." })
      .trim()
      .min(1, { error: "Enter your name." })
      .max(200, { error: "Use up to 200 characters." }),
    phone: z.string({ error: "Enter your phone number." }).transform((value, ctx) => {
      const phone = normalisePhone(value);
      if (!phone) {
        ctx.addIssue({
          code: "custom",
          message: "Enter a valid phone number, e.g. 98765 43210 or +44 20 7946 0958.",
        });
        return z.NEVER;
      }
      return phone;
    }),
    email: z.preprocess(
      blankToUndefined,
      z
        .string()
        .trim()
        .toLowerCase()
        .max(254, { error: "Use up to 254 characters." })
        .pipe(z.email({ error: "Enter a valid email address." }))
        .optional(),
    ),
    notes: z.preprocess(
      blankToUndefined,
      z.string().trim().max(500, { error: "Use up to 500 characters." }).optional(),
    ),
    /** Generated once per form: a retry returns the same booking. */
    idempotencyKey: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{8,64}$/, { error: "Invalid request key." })
      .optional(),
    /** The Turnstile token (required when the server has a CAPTCHA secret). */
    captchaToken: z.string().max(2048).optional(),
    /** Ticked "send me offers and greetings" (Task 12.8); never assumed. */
    marketingConsent: z.boolean().optional(),
  })
  .strict();
export type PortalBookingInput = z.infer<typeof portalBookingSchema>;
