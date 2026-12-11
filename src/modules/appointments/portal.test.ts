import { describe, expect, it } from "vitest";

import {
  formatBookingDate,
  formatSlotTime,
  portalBookingSchema,
  portalSlotsQuerySchema,
} from "./portal";

const BRANCH = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const SERVICE = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("portalBookingSchema", () => {
  it("normalises the phone number and email, blanks left out", () => {
    expect(
      portalBookingSchema.parse({
        branchId: BRANCH,
        serviceId: SERVICE,
        staffId: null,
        startAt: "2030-01-07T10:00:00+05:30",
        name: " Ravi ",
        phone: "98000 00001",
        email: " Ravi@Example.com ",
        notes: " ",
        idempotencyKey: "9b2f6c0e-key",
      }),
    ).toEqual({
      branchId: BRANCH,
      serviceId: SERVICE,
      staffId: null,
      startAt: "2030-01-07T10:00:00+05:30",
      name: "Ravi",
      phone: "+919800000001",
      email: "ravi@example.com",
      idempotencyKey: "9b2f6c0e-key",
    });
  });

  it("explains what is missing or wrong", () => {
    expect(
      messages(
        portalBookingSchema.safeParse({
          branchId: "main",
          serviceId: SERVICE,
          startAt: "10:00",
          name: "",
          phone: "123",
          email: "nope",
          idempotencyKey: "short",
        }),
      ),
    ).toEqual([
      "branchId: Choose a branch.",
      "startAt: Choose a time.",
      "name: Enter your name.",
      "phone: Enter a valid phone number, e.g. 98765 43210 or +44 20 7946 0958.",
      "email: Enter a valid email address.",
      "idempotencyKey: Invalid request key.",
    ]);
  });

  it("refuses fields it doesn't know (the customer can't name a customer)", () => {
    const result = portalBookingSchema.safeParse({
      branchId: BRANCH,
      serviceId: SERVICE,
      startAt: "2030-01-07T10:00:00+05:30",
      name: "Ravi",
      phone: "+919800000001",
      customerId: SERVICE,
    });
    expect(result.success).toBe(false);
  });
});

describe("portalSlotsQuerySchema", () => {
  it("takes a branch, service, date and maybe a staff member", () => {
    expect(
      portalSlotsQuerySchema.parse({
        branchId: BRANCH,
        serviceId: SERVICE,
        date: "2030-01-07",
        staffId: "",
      }),
    ).toEqual({ branchId: BRANCH, serviceId: SERVICE, date: "2030-01-07" });
    expect(portalSlotsQuerySchema.safeParse({ branchId: BRANCH, serviceId: SERVICE }).success).toBe(
      false,
    );
  });
});

describe("formatSlotTime", () => {
  it("writes the branch's wall-clock time on a 12-hour clock", () => {
    expect(formatSlotTime("2030-01-07T00:15:00")).toBe("12:15 AM");
    expect(formatSlotTime("2030-01-07T09:30:00")).toBe("9:30 AM");
    expect(formatSlotTime("2030-01-07T12:00:00")).toBe("12:00 PM");
    expect(formatSlotTime("2030-01-07T23:45:00")).toBe("11:45 PM");
  });
});

describe("formatBookingDate", () => {
  it("writes the day in full, whatever the reader's time zone", () => {
    expect(formatBookingDate("2030-01-07")).toBe("Monday, 7 January 2030");
    expect(formatBookingDate("2027-12-31")).toBe("Friday, 31 December 2027");
  });
});
