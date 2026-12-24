/**
 * Booking policies (FR-APT-12, Task 7.4): how far ahead customers can book
 * online, until when they can cancel or move a booking, how often they can
 * move it, how often start times are offered, when customers are emailed a
 * reminder (FR-APT-15, Task 7.10), and whether they can book on the
 * business's site at all (FR-APT-13, Task 7.11), the deposit online bookings
 * pay (Task 10.6) and how much of it goes back (Task 10.7). Client-safe.
 *
 * The business has one set of rules, and a branch may have its own instead.
 * Without any, the built-in BOOKING_POLICY_DEFAULTS apply. Every change is a
 * new version (set_booking_policy), so a booking keeps the rules it was made
 * under. The database checks every rule again.
 */
import { z } from "zod";

import { DEPOSIT_TYPES, describeDeposit, describeRefunds, type DepositType } from "./deposits";

/** Start times can be offered every 5, 10, 15, 20, 30 or 60 minutes. */
export const SLOT_INTERVALS = [5, 10, 15, 20, 30, 60] as const;

export interface BookingPolicyRules {
  /** Online bookings start at least this many minutes from now. */
  minAdvanceMin: number;
  /** … and at most this many days ahead. */
  maxAdvanceDays: number;
  /** Customers can cancel until this many hours before the start. */
  cancelCutoffHours: number;
  /** Customers can move a booking until this many hours before the start. */
  rescheduleCutoffHours: number;
  /** … at most this many times per booking (0: never). */
  maxReschedules: number;
  /** Start times every N minutes (one of SLOT_INTERVALS). */
  slotIntervalMin: number;
  /** Customers get a reminder (email, WhatsApp or SMS) this many hours before the start (0: none). */
  reminderHours: number;
  /** Customers can book on the business's site (off until the business turns it on). */
  onlineBooking: boolean;
  /** Online bookings pay a deposit (Task 10.6; needs a connected Razorpay account). */
  depositType: DepositType;
  /** fixed: the amount (at most the price); percent: 1 to 100; none: 0. */
  depositValue: number;
  /** Share of a paid deposit refunded when cancelled by the cut-off (Task 10.7). */
  cancelRefundPercent: number;
  /** … when cancelled later (at most cancelRefundPercent). */
  lateCancelRefundPercent: number;
  /** … when marked a no-show. */
  noShowRefundPercent: number;
}

/** The built-in rules. Keep in step with app_private.default_booking_policy. */
export const BOOKING_POLICY_DEFAULTS: Readonly<BookingPolicyRules> = {
  minAdvanceMin: 60,
  maxAdvanceDays: 60,
  cancelCutoffHours: 24,
  rescheduleCutoffHours: 24,
  maxReschedules: 2,
  slotIntervalMin: 15,
  reminderHours: 24,
  onlineBooking: false,
  depositType: "none",
  depositValue: 0,
  cancelRefundPercent: 100,
  lateCancelRefundPercent: 0,
  noShowRefundPercent: 0,
};

export interface BookingPolicy extends BookingPolicyRules {
  /** null: the built-in rules (nothing saved). */
  id: string | null;
  /** null: the whole business's rules. */
  branchId: string | null;
  /** 0: the built-in rules. */
  version: number;
}

/** A whole number from min to max; blank or missing: unchanged. */
const wholeNumber = (min: number, max: number, message: string) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce
      .number({ error: message })
      .int({ error: message })
      .min(min, { error: message })
      .max(max, { error: message })
      .optional(),
  );

/** PUT /api/v1/booking-policies/{business | branchId}: any rule; the rest stay. */
export const bookingPolicySchema = z
  .object({
    minAdvanceMin: wholeNumber(0, 43200, "Use 0 to 43200 minutes (30 days)."),
    maxAdvanceDays: wholeNumber(1, 365, "Use 1 to 365 days."),
    cancelCutoffHours: wholeNumber(0, 720, "Use 0 to 720 hours (30 days)."),
    rescheduleCutoffHours: wholeNumber(0, 720, "Use 0 to 720 hours (30 days)."),
    maxReschedules: wholeNumber(0, 20, "Use 0 to 20."),
    slotIntervalMin: wholeNumber(5, 60, "Choose 5, 10, 15, 20, 30 or 60 minutes.").refine(
      (v) => v === undefined || (SLOT_INTERVALS as readonly number[]).includes(v),
      { error: "Choose 5, 10, 15, 20, 30 or 60 minutes." },
    ),
    reminderHours: wholeNumber(0, 168, "Use 0 to 168 hours (7 days)."),
    onlineBooking: z.boolean({ error: "Use true or false." }).optional(),
    depositType: z
      .enum(DEPOSIT_TYPES, { error: "Choose no deposit, an amount or a percentage." })
      .optional(),
    depositValue: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.coerce
        .number({ error: "Enter the deposit." })
        .min(1, { error: "Enter at least 1." })
        .max(1_000_000, { error: "Use at most 10,00,000." })
        .multipleOf(0.01, { error: "Use up to 2 decimal places." })
        .optional(),
    ),
    cancelRefundPercent: wholeNumber(0, 100, "Use a whole percentage from 0 to 100."),
    lateCancelRefundPercent: wholeNumber(0, 100, "Use a whole percentage from 0 to 100."),
    noShowRefundPercent: wholeNumber(0, 100, "Use a whole percentage from 0 to 100."),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.depositType === "fixed" && p.depositValue === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["depositValue"],
        message: "Enter the deposit amount.",
      });
    }
    if (
      p.depositType === "percent" &&
      (p.depositValue === undefined || p.depositValue > 100 || !Number.isInteger(p.depositValue))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["depositValue"],
        message: "Enter a whole percentage from 1 to 100.",
      });
    }
    if (
      p.cancelRefundPercent !== undefined &&
      p.lateCancelRefundPercent !== undefined &&
      p.lateCancelRefundPercent > p.cancelRefundPercent
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["lateCancelRefundPercent"],
        message: "A late cancellation can't get back more than one in time.",
      });
    }
    if (
      p.minAdvanceMin !== undefined &&
      p.maxAdvanceDays !== undefined &&
      p.minAdvanceMin >= p.maxAdvanceDays * 1440
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["minAdvanceMin"],
        message: "The earliest booking must come before the latest.",
      });
    }
  });
export type BookingPolicyInput = z.infer<typeof bookingPolicySchema>;

/** The scope in /api/v1/booking-policies/{scope}: "business" or a branch id. */
export const bookingPolicyScopeSchema = z.union([
  z.literal("business"),
  z.uuid({ error: "Use business or a branch id." }),
]);

/** The rules in force at a branch (null: the business's): its own, the business's, or the built-in ones. */
export function effectiveBookingPolicy(
  policies: readonly BookingPolicy[],
  branchId: string | null,
): BookingPolicy {
  return (
    (branchId === null ? undefined : policies.find((p) => p.branchId === branchId)) ??
    policies.find((p) => p.branchId === null) ?? {
      id: null,
      branchId: null,
      version: 0,
      ...BOOKING_POLICY_DEFAULTS,
    }
  );
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** "1 hour", "90 minutes", "2 days". */
export function formatMinutes(minutes: number): string {
  if (minutes === 0) return "no time";
  if (minutes % 1440 === 0) return plural(minutes / 1440, "day");
  if (minutes % 60 === 0) return plural(minutes / 60, "hour");
  return plural(minutes, "minute");
}

/** The rules in plain sentences, for the pages and the booking portal. */
export function describeBookingPolicy(rules: BookingPolicyRules): string[] {
  const book =
    rules.minAdvanceMin === 0
      ? `Customers can book online up to ${plural(rules.maxAdvanceDays, "day")} ahead.`
      : `Customers can book online from ${formatMinutes(rules.minAdvanceMin)} to ${plural(
          rules.maxAdvanceDays,
          "day",
        )} ahead.`;
  const cancel =
    rules.cancelCutoffHours === 0
      ? "until it starts"
      : `until ${formatMinutes(rules.cancelCutoffHours * 60)} before`;
  const move =
    rules.maxReschedules === 0
      ? "Bookings can't be moved online."
      : `A booking can be moved until ${
          rules.rescheduleCutoffHours === 0
            ? "it starts"
            : `${formatMinutes(rules.rescheduleCutoffHours * 60)} before`
        }, ${rules.maxReschedules === 1 ? "once" : `up to ${rules.maxReschedules} times`}.`;
  return [
    book,
    `They can cancel ${cancel}.`,
    move,
    `Start times every ${formatMinutes(rules.slotIntervalMin)}.`,
    rules.reminderHours === 0
      ? "No reminders."
      : `Customers get a reminder ${formatMinutes(rules.reminderHours * 60)} before.`,
    ...(rules.depositType === "none"
      ? []
      : [
          `${describeDeposit({ type: rules.depositType, value: rules.depositValue })} is paid when booking online.`,
          ...describeRefunds({
            cancelCutoffHours: rules.cancelCutoffHours,
            cancelPercent: rules.cancelRefundPercent,
            lateCancelPercent: rules.lateCancelRefundPercent,
            noShowPercent: rules.noShowRefundPercent,
          }),
        ]),
  ];
}
