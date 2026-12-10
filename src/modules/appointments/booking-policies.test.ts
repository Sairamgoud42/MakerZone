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
      "Customers get a reminder email 1 day before.",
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
      }),
    ).toEqual([
      "Customers can book online up to 1 day ahead.",
      "They can cancel until it starts.",
      "Bookings can't be moved online.",
      "Start times every 30 minutes.",
      "No reminder emails.",
    ]);
    expect(describeBookingPolicy({ ...BOOKING_POLICY_DEFAULTS, maxReschedules: 1 })[2]).toBe(
      "A booking can be moved until 1 day before, once.",
    );
    expect(describeBookingPolicy({ ...BOOKING_POLICY_DEFAULTS, reminderHours: 2 })[4]).toBe(
      "Customers get a reminder email 2 hours before.",
    );
  });
});
