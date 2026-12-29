import { describe, expect, it } from "vitest";

import {
  consultationTypeSchema,
  describeAge,
  registerPatientSchema,
  updatePatientSchema,
  visitsQuerySchema,
} from ".";

const CUSTOMER = "6f1c1a52-4d3e-4c55-9d38-2b8f3a1c0e11";

describe("registerPatientSchema", () => {
  it("takes someone new, with blanks as not given", () => {
    expect(
      registerPatientSchema.parse({
        customer: { fullName: " Meera ", phone: "98123 45678", gender: "", dob: "" },
        patientNumber: "",
        bloodGroup: "",
        emergencyContactPhone: "98000 00009",
      }),
    ).toEqual({
      customer: {
        fullName: "Meera",
        phone: "+919812345678",
        gender: null,
        dob: null,
        marketingConsent: false,
      },
      patientNumber: null,
      bloodGroup: null,
      emergencyContactPhone: "+919800000009",
    });
  });

  it("needs either a customer or a new one", () => {
    expect(registerPatientSchema.safeParse({ customerId: CUSTOMER }).success).toBe(true);
    expect(registerPatientSchema.safeParse({}).success).toBe(false);
    expect(
      registerPatientSchema.safeParse({ customerId: CUSTOMER, customer: { fullName: "M" } })
        .success,
    ).toBe(false);
  });

  it("refuses anything medical", () => {
    expect(
      registerPatientSchema.safeParse({ customerId: CUSTOMER, diagnosis: "flu" }).success,
    ).toBe(false);
  });
});

describe("updatePatientSchema", () => {
  it("keeps a number, clears the rest", () => {
    expect(updatePatientSchema.parse({ bloodGroup: "" })).toEqual({ bloodGroup: null });
    expect(updatePatientSchema.safeParse({ patientNumber: "" }).success).toBe(false);
    expect(updatePatientSchema.safeParse({ bloodGroup: "C+" }).success).toBe(false);
    expect(updatePatientSchema.safeParse({}).success).toBe(false);
  });
});

it("consultation kinds may be cleared", () => {
  expect(consultationTypeSchema.parse({ kind: null })).toEqual({ kind: null });
  expect(consultationTypeSchema.safeParse({ kind: "surgery" }).success).toBe(false);
});

it("visits page with both parts of the cursor", () => {
  expect(visitsQuerySchema.parse({})).toEqual({ limit: 20 });
  expect(visitsQuerySchema.safeParse({ beforeId: CUSTOMER }).success).toBe(false);
});

describe("describeAge", () => {
  it.each([
    ["1990-12-29", "36 years"],
    ["1990-12-30", "35 years"],
    ["2026-11-29", "1 month"],
    ["2025-01-10", "23 months"],
    ["2024-12-29", "2 years"],
    ["2026-12-29", "0 months"],
    ["2027-01-01", null],
    [null, null],
  ])("%s is %s", (dob, age) => {
    expect(describeAge(dob, "2026-12-29")).toBe(age);
  });
});
