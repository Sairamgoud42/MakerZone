import { describe, expect, it } from "vitest";

import {
  listPaymentsQuerySchema,
  parsePaymentOption,
  paymentOption,
  paymentSummaryQuerySchema,
  recordPaymentsSchema,
  reversePaymentSchema,
} from "./payments";

describe("recordPaymentsSchema", () => {
  it("parses a split from form strings", () => {
    expect(
      recordPaymentsSchema.parse({
        payments: [
          { method: "cash", amount: "1,000", reference: "" },
          { method: "upi", amount: "180.50", reference: " UPI123 " },
        ],
      }),
    ).toEqual({
      payments: [
        { method: "cash", amount: 1000 },
        { method: "upi", amount: 180.5, reference: "UPI123" },
      ],
    });
  });

  it("refuses zero, more than 2 decimals and unknown methods", () => {
    for (const payment of [
      { method: "cash", amount: "0" },
      { method: "cash", amount: "10.005" },
      { method: "barter", amount: "10" },
      { method: "cash", amount: "" },
    ]) {
      expect(recordPaymentsSchema.safeParse({ payments: [payment] }).success).toBe(false);
    }
  });

  it("splits into at most 10 parts", () => {
    const parts = Array.from({ length: 11 }, () => ({ method: "cash", amount: 1 }));
    expect(recordPaymentsSchema.safeParse({ payments: parts }).success).toBe(false);
    expect(recordPaymentsSchema.safeParse({ payments: [] }).success).toBe(false);
  });
});

describe("reversePaymentSchema", () => {
  it("needs a reason", () => {
    expect(reversePaymentSchema.safeParse({ reason: " " }).success).toBe(false);
  });
});

describe("queries", () => {
  it("checks dates and their order", () => {
    expect(listPaymentsQuerySchema.parse({ from: "2026-12-03" })).toMatchObject({
      from: "2026-12-03",
      page: 1,
    });
    expect(
      paymentSummaryQuerySchema.safeParse({ from: "2026-12-03", to: "2026-12-01" }).success,
    ).toBe(false);
  });
});

describe("payment options", () => {
  it("round-trips a method and a membership through a list's value", () => {
    const held = { method: "membership", customerMembershipId: "m-1" } as const;
    expect(paymentOption(held)).toBe("membership:m-1");
    expect(parsePaymentOption(paymentOption(held))).toEqual(held);
    expect(parsePaymentOption(paymentOption({ method: "upi" }))).toEqual({ method: "upi" });
  });
});
