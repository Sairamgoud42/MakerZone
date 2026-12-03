import { describe, expect, it } from "vitest";

import {
  billDiscountSchema,
  discountSettingsSchema,
  formatApprovalCode,
  issueApprovalSchema,
} from "./discounts";
import { invoiceLineSchema } from "./invoices";
import { taxLineSchema } from "./tax";

describe("billDiscountSchema", () => {
  it("is an amount or a percentage", () => {
    expect(billDiscountSchema.parse({ amount: "1,000" })).toEqual({ amount: 1000 });
    expect(billDiscountSchema.parse({ percent: "12.5" })).toEqual({ percent: 12.5 });
    expect(billDiscountSchema.safeParse({ amount: 10, percent: 5 }).success).toBe(false);
    expect(billDiscountSchema.safeParse({ percent: 120 }).success).toBe(false);
  });
});

describe("discountSettingsSchema", () => {
  it("takes a percentage, or blank for no limit", () => {
    expect(discountSettingsSchema.parse({ discountApprovalPercent: "10" })).toEqual({
      discountApprovalPercent: 10,
    });
    expect(discountSettingsSchema.parse({ discountApprovalPercent: "" })).toEqual({
      discountApprovalPercent: null,
    });
    expect(discountSettingsSchema.safeParse({ discountApprovalPercent: "150" }).success).toBe(
      false,
    );
  });
});

describe("issueApprovalSchema", () => {
  it("defaults the cap and refuses 0%", () => {
    const branchId = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(issueApprovalSchema.parse({ branchId, maxPercent: "" })).toEqual({ branchId });
    expect(issueApprovalSchema.safeParse({ branchId, maxPercent: "0" }).success).toBe(false);
  });
});

describe("formatApprovalCode", () => {
  it("shows codes the same way however they were typed", () => {
    expect(formatApprovalCode("abcd efgh")).toBe("ABCD-EFGH");
    expect(formatApprovalCode("ABCDEFGH")).toBe("ABCD-EFGH");
    expect(formatApprovalCode("abc")).toBe("ABC");
  });
});

describe("line discounts", () => {
  it("are an amount or a percentage, not both", () => {
    const service = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    expect(invoiceLineSchema.parse({ serviceId: service, discountPercent: "10" })).toEqual({
      serviceId: service,
      discountPercent: 10,
    });
    expect(
      invoiceLineSchema.safeParse({ serviceId: service, discount: "50", discountPercent: "10" })
        .success,
    ).toBe(false);
    expect(
      taxLineSchema.safeParse({ unitPrice: 100, discount: 5, discountPercent: 10 }).success,
    ).toBe(false);
    expect(taxLineSchema.parse({ unitPrice: 100, discountPercent: "10" })).toMatchObject({
      discount: 0,
      discountPercent: 10,
    });
  });
});
