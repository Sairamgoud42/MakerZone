import { describe, expect, it } from "vitest";

import {
  cancelBlockedText,
  customerCancelSchema,
  customerCodeRequestSchema,
  customerCodeVerifySchema,
  splitBookings,
  type CustomerBooking,
} from "./customer-portal";

const booking = (over: Partial<CustomerBooking> = {}): CustomerBooking => ({
  id: "a-1",
  status: "confirmed",
  startAt: "2030-01-07T04:30:00Z",
  endAt: "2030-01-07T05:00:00Z",
  localStart: "2030-01-07T10:00:00",
  branchName: "Main",
  branchPhone: "+919876543210",
  staffName: "Asha",
  services: "Cut",
  total: 400,
  currency: "INR",
  deposit: null,
  cancel: { allowed: true, until: "2030-01-06T04:30:00Z", refund: null, reason: null },
  ...over,
});

describe("customerCodeRequestSchema", () => {
  it("takes the number as the booking portal does", () => {
    expect(customerCodeRequestSchema.parse({ phone: "98765 43210" })).toEqual({
      phone: "+919876543210",
    });
    expect(
      customerCodeRequestSchema.parse({ phone: "+44 20 7946 0958", captchaToken: "t" }),
    ).toEqual({ phone: "+442079460958", captchaToken: "t" });
  });

  it("says what a valid number looks like", () => {
    const r = customerCodeRequestSchema.safeParse({ phone: "12" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(
      "Enter a valid phone number, e.g. 98765 43210 or +44 20 7946 0958.",
    );
  });
});

describe("customerCodeVerifySchema", () => {
  it("wants the 6 digits", () => {
    expect(customerCodeVerifySchema.parse({ phone: "9876543210", code: " 012345 " })).toEqual({
      phone: "+919876543210",
      code: "012345",
    });
    expect(
      customerCodeVerifySchema.safeParse({ phone: "9876543210", code: "12345" }).error?.issues[0]
        ?.message,
    ).toBe("Enter the 6-digit code.");
  });
});

describe("customerCancelSchema", () => {
  it("takes an optional reason up to 500 characters", () => {
    expect(customerCancelSchema.parse({})).toEqual({});
    expect(customerCancelSchema.parse({ reason: " Unwell " })).toEqual({ reason: "Unwell" });
    expect(customerCancelSchema.safeParse({ reason: "x".repeat(501) }).success).toBe(false);
    expect(customerCancelSchema.safeParse({ other: 1 }).success).toBe(false);
  });
});

describe("splitBookings", () => {
  const now = new Date("2030-01-01T00:00:00Z");

  it("puts what's still to come first, soonest first", () => {
    const later = booking({
      id: "later",
      startAt: "2030-02-01T04:30:00Z",
      endAt: "2030-02-01T05:00:00Z",
    });
    const soon = booking({ id: "soon" });
    const done = booking({
      id: "done",
      status: "completed",
      startAt: "2029-12-01T04:30:00Z",
      endAt: "2029-12-01T05:00:00Z",
    });
    const off = booking({ id: "off", status: "cancelled" });
    const older = booking({
      id: "older",
      status: "no_show",
      startAt: "2029-11-01T04:30:00Z",
      endAt: "2029-11-01T05:00:00Z",
    });
    const { upcoming, past } = splitBookings([later, done, soon, off, older], now);
    expect(upcoming.map((b) => b.id)).toEqual(["soon", "later"]);
    expect(past.map((b) => b.id)).toEqual(["off", "done", "older"]);
  });
});

describe("cancelBlockedText", () => {
  it("says to call when it's too late online", () => {
    const late = booking({ cancel: { allowed: false, until: "", refund: null, reason: "late" } });
    expect(cancelBlockedText(late)).toBe(
      "It's too late to cancel online. To cancel or change it, call Main on +919876543210.",
    );
    expect(cancelBlockedText({ ...late, branchPhone: null })).toBe(
      "It's too late to cancel online. To cancel or change it, please contact Main.",
    );
  });

  it("says nothing otherwise", () => {
    expect(cancelBlockedText(booking())).toBeNull();
    expect(
      cancelBlockedText(
        booking({ cancel: { allowed: false, until: "", refund: null, reason: "status" } }),
      ),
    ).toBeNull();
  });
});
