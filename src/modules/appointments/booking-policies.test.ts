import { describe, expect, it } from "vitest";

import {
  BOOKING_POLICY_DEFAULTS,
  bookingPolicySchema,
  bookingPolicyScopeSchema,
  describeBookingPolicy,
  effectiveBookingPolicy,
  formatMinutes,
  type BookingPolicy,
} from "./booking-policies";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const NORTH = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("bookingPolicySchema", () => {
  it("takes numbers or form strings, blanks left out", () => {
    expect(
      bookingPolicySchema.parse({
        minAdvanceMin: "30",
        maxAdvanceDays: 90,
        cancelCutoffHours: " ",
        rescheduleCutoffHours: "0",
        maxReschedules: 1,
        slotIntervalMin: "10",
        reminderHours: "2",
        onlineBooking: true,
      }),
    ).toEqual({
      minAdvanceMin: 30,
      maxAdvanceDays: 90,
      rescheduleCutoffHours: 0,
      maxReschedules: 1,
      slotIntervalMin: 10,
      reminderHours: 2,
      onlineBooking: true,
    });
    expect(bookingPolicySchema.parse({})).toEqual({});
  });

  it("refuses values out of range, odd intervals and unknown keys", () => {
    expect(
      messages(
        bookingPolicySchema.safeParse({
          minAdvanceMin: -1,
          maxAdvanceDays: "1.5",
          maxReschedules: 21,
          slotIntervalMin: 25,
          reminderHours: 169,
          onlineBooking: "yes",
        }),
      ),
    ).toEqual([
      "minAdvanceMin: Use 0 to 43200 minutes (30 days).",
      "maxAdvanceDays: Use 1 to 365 days.",
      "maxReschedules: Use 0 to 20.",
      "slotIntervalMin: Choose 5, 10, 15, 20, 30 or 60 minutes.",
      "reminderHours: Use 0 to 168 hours (7 days).",
      "onlineBooking: Use true or false.",
    ]);
    expect(bookingPolicySchema.safeParse({ depositType: "fixed" }).success).toBe(false);
  });

  it("takes a deposit: a fixed amount, or a whole percentage (Task 10.6)", () => {
    expect(bookingPolicySchema.parse({ depositType: "fixed", depositValue: "199.50" })).toEqual({
      depositType: "fixed",
      depositValue: 199.5,
    });
    expect(bookingPolicySchema.parse({ depositType: "percent", depositValue: 25 })).toEqual({
      depositType: "percent",
      depositValue: 25,
    });
    // No deposit: the form's blank amount is left out.
    expect(bookingPolicySchema.parse({ depositType: "none", depositValue: "" })).toEqual({
      depositType: "none",
    });
    expect(messages(bookingPolicySchema.safeParse({ depositType: "fixed" }))).toEqual([
      "depositValue: Enter the deposit amount.",
    ]);
    expect(
      messages(bookingPolicySchema.safeParse({ depositType: "percent", depositValue: 12.5 })),
    ).toEqual(["depositValue: Enter a whole percentage from 1 to 100."]);
    expect(
      messages(bookingPolicySchema.safeParse({ depositType: "percent", depositValue: 101 })),
    ).toEqual(["depositValue: Enter a whole percentage from 1 to 100."]);
    expect(
      messages(bookingPolicySchema.safeParse({ depositType: "fixed", depositValue: 0.5 })),
    ).toEqual(["depositValue: Enter at least 1."]);
    expect(messages(bookingPolicySchema.safeParse({ depositType: "half" }))).toEqual([
      "depositType: Choose no deposit, an amount or a percentage.",
    ]);
  });

  it("needs the earliest booking before the latest", () => {
    expect(
      messages(bookingPolicySchema.safeParse({ minAdvanceMin: 1440, maxAdvanceDays: 1 })),
    ).toEqual(["minAdvanceMin: The earliest booking must come before the latest."]);
  });
});

describe("bookingPolicyScopeSchema", () => {
  it("is the business or a branch", () => {
    expect(bookingPolicyScopeSchema.parse("business")).toBe("business");
    expect(bookingPolicyScopeSchema.parse(MAIN)).toBe(MAIN);
    expect(bookingPolicyScopeSchema.safeParse("main").success).toBe(false);
  });
});

describe("effectiveBookingPolicy", () => {
  const policy = (branchId: string | null, maxReschedules: number): BookingPolicy => ({
    id: `${branchId ?? "business"}-v1`,
    branchId,
    version: 1,
    ...BOOKING_POLICY_DEFAULTS,
    maxReschedules,
  });

  it("is the built-in rules when nothing is saved", () => {
    expect(effectiveBookingPolicy([], MAIN)).toEqual({
      id: null,
      branchId: null,
      version: 0,
      ...BOOKING_POLICY_DEFAULTS,
    });
  });

  it("is the branch's own, else the business's", () => {
    const policies = [policy(null, 3), policy(MAIN, 0)];
    expect(effectiveBookingPolicy(policies, MAIN).maxReschedules).toBe(0);
    expect(effectiveBookingPolicy(policies, NORTH).maxReschedules).toBe(3);
    expect(effectiveBookingPolicy(policies, null).maxReschedules).toBe(3);
    expect(effectiveBookingPolicy([policy(MAIN, 0)], null).version).toBe(0);
  });
});

describe("describing the rules", () => {
  it("formats durations", () => {
    expect([0, 1, 45, 60, 90, 120, 1440, 2880].map(formatMinutes)).toEqual([
      "no time",
      "1 minute",
      "45 minutes",
      "1 hour",
      "90 minutes",
      "2 hours",
      "1 day",
      "2 days",
    ]);
  });

  it("says the built-in rules in plain words", () => {
    expect(describeBookingPolicy(BOOKING_POLICY_DEFAULTS)).toEqual([
      "Customers can book online from 1 hour to 60 days ahead.",
      "They can cancel until 1 day before.",
      "A booking can be moved until 1 day before, up to 2 times.",
      "Start times every 15 minutes.",
      "Customers get a reminder 1 day before.",
    ]);
  });

  it("covers no lead time, no cut-offs and no moves", () => {
    expect(
      describeBookingPolicy({
        minAdvanceMin: 0,
        maxAdvanceDays: 1,
        cancelCutoffHours: 0,
        rescheduleCutoffHours: 0,
        maxReschedules: 0,
        slotIntervalMin: 30,
        reminderHours: 0,
        onlineBooking: true,
        depositType: "none",
        depositValue: 0,
        cancelRefundPercent: 100,
        lateCancelRefundPercent: 0,
        noShowRefundPercent: 0,
      }),
    ).toEqual([
      "Customers can book online up to 1 day ahead.",
      "They can cancel until it starts.",
      "Bookings can't be moved online.",
      "Start times every 30 minutes.",
      "No reminders.",
    ]);
    expect(describeBookingPolicy({ ...BOOKING_POLICY_DEFAULTS, maxReschedules: 1 })[2]).toBe(
      "A booking can be moved until 1 day before, once.",
    );
    expect(describeBookingPolicy({ ...BOOKING_POLICY_DEFAULTS, reminderHours: 2 })[4]).toBe(
      "Customers get a reminder 2 hours before.",
    );
    expect(
      describeBookingPolicy({
        ...BOOKING_POLICY_DEFAULTS,
        depositType: "fixed",
        depositValue: 200,
      })[5],
    ).toBe("A deposit of ₹200 (or the price, if less) is paid when booking online.");
    expect(
      describeBookingPolicy({
        ...BOOKING_POLICY_DEFAULTS,
        depositType: "percent",
        depositValue: 25,
      })[5],
    ).toBe("A deposit of 25% of the price is paid when booking online.");
  });

  it("says how much of the deposit goes back (Task 10.7)", () => {
    expect(
      describeBookingPolicy({
        ...BOOKING_POLICY_DEFAULTS,
        depositType: "fixed",
        depositValue: 200,
      }).slice(6),
    ).toEqual([
      "Cancelled at least 1 day before: the deposit is refunded in full.",
      "Cancelled later: the deposit isn't refunded.",
      "Not turning up: the deposit isn't refunded.",
    ]);
    expect(
      describeBookingPolicy({
        ...BOOKING_POLICY_DEFAULTS,
        depositType: "percent",
        depositValue: 20,
        cancelCutoffHours: 0,
        noShowRefundPercent: 50,
      }).slice(6),
    ).toEqual([
      "Cancelled before it starts: the deposit is refunded in full.",
      "Not turning up: 50% of the deposit is refunded.",
    ]);
    expect(describeBookingPolicy(BOOKING_POLICY_DEFAULTS)).toHaveLength(5);
  });

  it("checks the refund percentages", () => {
    expect(
      bookingPolicySchema.safeParse({
        cancelRefundPercent: "100",
        lateCancelRefundPercent: 50,
        noShowRefundPercent: 0,
      }).data,
    ).toEqual({ cancelRefundPercent: 100, lateCancelRefundPercent: 50, noShowRefundPercent: 0 });
    const issues = (input: Record<string, unknown>) =>
      bookingPolicySchema.safeParse(input).error?.issues.map((i) => [i.path.join("."), i.message]);
    expect(issues({ noShowRefundPercent: 101 })).toEqual([
      ["noShowRefundPercent", "Use a whole percentage from 0 to 100."],
    ]);
    expect(issues({ cancelRefundPercent: 12.5 })).toEqual([
      ["cancelRefundPercent", "Use a whole percentage from 0 to 100."],
    ]);
    expect(issues({ cancelRefundPercent: 50, lateCancelRefundPercent: 60 })).toEqual([
      ["lateCancelRefundPercent", "A late cancellation can't get back more than one in time."],
    ]);
  });
});
