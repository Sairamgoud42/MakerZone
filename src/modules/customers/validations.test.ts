import { describe, expect, it } from "vitest";

import {
  createCustomerSchema,
  formatPhone,
  listCustomersQuerySchema,
  normalisePhone,
  updateCustomerSchema,
} from "./validations";

describe("normalisePhone", () => {
  it.each([
    ["98765 43210", "+919876543210"],
    ["098765-43210", "+919876543210"],
    ["91 98765 43210", "+919876543210"],
    ["+91 (98765) 43210", "+919876543210"],
    ["+44 20 7946 0958", "+442079460958"],
    ["0044 20 7946 0958", "+442079460958"],
    ["+1.415.555.0100", "+14155550100"],
  ])("%s → %s", (input, expected) => {
    expect(normalisePhone(input)).toBe(expected);
  });

  it.each(["12345", "call me", "+0123456789", "+1234567890123456", "98765 4321"])(
    "refuses %s",
    (input) => {
      expect(normalisePhone(input)).toBeNull();
    },
  );
});

describe("formatPhone", () => {
  it("groups Indian numbers and leaves others as stored", () => {
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    expect(formatPhone("+442079460958")).toBe("+442079460958");
    expect(formatPhone(null)).toBe("");
  });

  it("round-trips through normalisePhone", () => {
    expect(normalisePhone(formatPhone("+919876543210"))).toBe("+919876543210");
  });
});

describe("createCustomerSchema", () => {
  it("needs only a name; blanks become null", () => {
    expect(
      createCustomerSchema.parse({
        fullName: "  Asha Rao ",
        phone: "",
        email: " ",
        gender: "",
        dob: "",
        notes: "",
      }),
    ).toEqual({
      fullName: "Asha Rao",
      phone: null,
      email: null,
      gender: null,
      dob: null,
      notes: null,
      marketingConsent: false,
    });
  });

  it("normalises phone and email", () => {
    const parsed = createCustomerSchema.parse({
      fullName: "Asha",
      phone: "98765 43210",
      email: " Asha@Example.COM ",
    });
    expect(parsed).toMatchObject({ phone: "+919876543210", email: "asha@example.com" });
  });

  it("names each bad field", () => {
    const result = createCustomerSchema.safeParse({
      fullName: "",
      phone: "123",
      email: "nope",
      gender: "unknown",
      dob: "2999-01-01",
      anniversary: "2024-02-30",
      code: "has space",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0]).sort()).toEqual(
      ["anniversary", "code", "dob", "email", "fullName", "gender", "phone"].sort(),
    );
  });

  it("refuses unknown fields", () => {
    expect(createCustomerSchema.safeParse({ fullName: "A", tenantId: "x" }).success).toBe(false);
  });
});

describe("updateCustomerSchema", () => {
  it("accepts one change and keeps null (clears)", () => {
    expect(updateCustomerSchema.parse({ email: null })).toEqual({ email: null });
  });

  it("needs at least one change", () => {
    expect(updateCustomerSchema.safeParse({}).success).toBe(false);
  });
});

describe("listCustomersQuerySchema", () => {
  it("defaults to page 1 of 25", () => {
    expect(listCustomersQuerySchema.parse({})).toEqual({ page: 1, pageSize: 25 });
  });

  it("coerces query-string numbers", () => {
    expect(listCustomersQuerySchema.parse({ q: " asha ", page: "3", pageSize: "50" })).toEqual({
      q: "asha",
      page: 3,
      pageSize: 50,
    });
  });
});
