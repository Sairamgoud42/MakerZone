import { describe, expect, it } from "vitest";

import {
  GST_STATES,
  STANDARD_GST_RATES,
  calculateTaxSchema,
  createTaxRateSchema,
  describeTaxRate,
  taxSettingsSchema,
  updateTaxRateSchema,
} from "./tax";

const BRANCH = "0f8fad5b-d9cb-469f-a165-70867728950e";
const RATE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("createTaxRateSchema", () => {
  it("parses a taxable rate with optional cess", () => {
    expect(createTaxRateSchema.parse({ name: " GST 18% ", rate: "18", cessRate: "" })).toEqual({
      name: "GST 18%",
      rate: 18,
      cessRate: 0,
      kind: "taxable",
    });
  });

  it("needs a taxable rate above 0%", () => {
    const result = createTaxRateSchema.safeParse({ name: "Zero", rate: 0 });
    expect(result.error?.issues[0]).toMatchObject({ path: ["rate"] });
  });

  it("keeps exempt, nil-rated and non-GST at 0%", () => {
    expect(createTaxRateSchema.safeParse({ name: "Exempt", rate: 0, kind: "exempt" }).success).toBe(
      true,
    );
    expect(createTaxRateSchema.safeParse({ name: "Odd", rate: 5, kind: "exempt" }).success).toBe(
      false,
    );
  });

  it("refuses more than 2 decimals and out-of-range values", () => {
    expect(createTaxRateSchema.safeParse({ name: "X", rate: "18.125" }).success).toBe(false);
    expect(createTaxRateSchema.safeParse({ name: "X", rate: 101 }).success).toBe(false);
  });

  it("accepts every standard rate", () => {
    for (const rate of STANDARD_GST_RATES) {
      expect(createTaxRateSchema.safeParse(rate).success).toBe(true);
    }
  });
});

describe("updateTaxRateSchema", () => {
  it("renames or (de)activates, but never changes the percentage", () => {
    expect(updateTaxRateSchema.parse({ isActive: false })).toEqual({ isActive: false });
    expect(updateTaxRateSchema.safeParse({ rate: 12 }).success).toBe(false);
    expect(updateTaxRateSchema.safeParse({}).success).toBe(false);
  });
});

describe("taxSettingsSchema", () => {
  it("accepts any subset", () => {
    expect(taxSettingsSchema.parse({ taxRounding: "invoice" })).toEqual({ taxRounding: "invoice" });
    expect(taxSettingsSchema.safeParse({ taxRounding: "bankers" }).success).toBe(false);
  });
});

describe("calculateTaxSchema", () => {
  it("fills line defaults from form strings", () => {
    expect(
      calculateTaxSchema.parse({
        branchId: BRANCH,
        placeOfSupply: "",
        lines: [{ unitPrice: "1,180", qty: "", discount: "", taxRateId: RATE }],
      }),
    ).toEqual({
      branchId: BRANCH,
      placeOfSupply: null,
      lines: [{ unitPrice: 1180, qty: 1, discount: 0, taxRateId: RATE, priceIncludesTax: null }],
    });
  });

  it("needs lines and a 2-digit state", () => {
    expect(calculateTaxSchema.safeParse({ branchId: BRANCH, lines: [] }).success).toBe(false);
    expect(
      calculateTaxSchema.safeParse({
        branchId: BRANCH,
        placeOfSupply: "KA",
        lines: [{ unitPrice: 1 }],
      }).success,
    ).toBe(false);
  });
});

describe("describeTaxRate", () => {
  it.each([
    [{ rate: 18, cessRate: 0, kind: "taxable" as const }, "18%"],
    [{ rate: 28, cessRate: 12, kind: "taxable" as const }, "28% + 12% cess"],
    [{ rate: 0, cessRate: 0, kind: "exempt" as const }, "Exempt"],
  ])("%o → %s", (rate, text) => {
    expect(describeTaxRate(rate)).toBe(text);
  });
});

describe("GST_STATES", () => {
  it("has unique 2-digit codes", () => {
    const codes = GST_STATES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((c) => /^[0-9]{2}$/.test(c))).toBe(true);
  });
});
