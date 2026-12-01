import { describe, expect, it } from "vitest";

import { businessProfileSchema, businessSettingsSchema } from "./business-settings";

describe("businessProfileSchema", () => {
  it("normalises the profile and clears blanks", () => {
    expect(
      businessProfileSchema.parse({
        legalName: " Glow Beauty Pvt Ltd ",
        displayName: "Glow",
        businessType: "spa",
        pan: "abcde1234f",
        email: " Hello@Glow.IN ",
        phone: "+91 98765-43210",
        address: { line1: "12 MG Road", line2: "", city: "Bengaluru" },
      }),
    ).toEqual({
      legalName: "Glow Beauty Pvt Ltd",
      displayName: "Glow",
      businessType: "spa",
      pan: "ABCDE1234F",
      email: "hello@glow.in",
      phone: "+919876543210",
      address: { line1: "12 MG Road", city: "Bengaluru" },
    });
    expect(businessProfileSchema.parse({ pan: "", email: "  " })).toEqual({
      pan: null,
      email: null,
    });
  });

  it("rejects bad values, the slug and empty changes", () => {
    const result = businessProfileSchema.safeParse({
      legalName: "",
      businessType: "bakery",
      pan: "12345",
      email: "nope",
      phone: "call me",
    });
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      "businessType",
      "email",
      "legalName",
      "pan",
      "phone",
    ]);
    expect(businessProfileSchema.safeParse({ slug: "mine" }).success).toBe(false);
    expect(businessProfileSchema.safeParse({ address: { street: "x" } }).success).toBe(false);
    expect(businessProfileSchema.safeParse({}).success).toBe(false);
  });
});

describe("businessSettingsSchema", () => {
  it("accepts any subset and coerces numbers from form values", () => {
    expect(
      businessSettingsSchema.parse({
        locale: "en-GB",
        dateFormat: "YYYY-MM-DD",
        firstDayOfWeek: "0",
        fyStartMonth: "4",
        invoicePrefix: "glw",
        invoiceResetYearly: true,
      }),
    ).toEqual({
      locale: "en-GB",
      dateFormat: "YYYY-MM-DD",
      firstDayOfWeek: 0,
      fyStartMonth: 4,
      invoicePrefix: "GLW",
      invoiceResetYearly: true,
    });
  });

  it("rejects out-of-range values and unknown keys", () => {
    const result = businessSettingsSchema.safeParse({
      locale: "english",
      dateFormat: "D/M/YY",
      firstDayOfWeek: 7,
      fyStartMonth: 13,
    });
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      "dateFormat",
      "firstDayOfWeek",
      "fyStartMonth",
      "locale",
    ]);
    expect(businessSettingsSchema.safeParse({ owner: "me" }).success).toBe(false);
  });
});
