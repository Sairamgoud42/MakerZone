import { describe, expect, it } from "vitest";

import {
  addressLines,
  amountInWords,
  formatAmount,
  gstStateName,
  invoiceFileName,
  numberInWords,
  taxSummary,
} from "./invoice-format";

describe("numberInWords", () => {
  it.each([
    [0, "Zero"],
    [7, "Seven"],
    [19, "Nineteen"],
    [40, "Forty"],
    [99, "Ninety Nine"],
    [100, "One Hundred"],
    [1180, "One Thousand One Hundred Eighty"],
    [100_000, "One Lakh"],
    [118_000, "One Lakh Eighteen Thousand"],
    [9_999_999, "Ninety Nine Lakh Ninety Nine Thousand Nine Hundred Ninety Nine"],
    [12_500_000, "One Crore Twenty Five Lakh"],
    [
      1_234_567_890,
      "One Hundred Twenty Three Crore Forty Five Lakh Sixty Seven Thousand Eight Hundred Ninety",
    ],
  ])("%d → %s", (n, words) => {
    expect(numberInWords(n)).toBe(words);
  });
});

describe("amountInWords", () => {
  it("says rupees and paise", () => {
    expect(amountInWords(1180)).toBe("Rupees One Thousand One Hundred Eighty Only");
    expect(amountInWords(1180.5)).toBe(
      "Rupees One Thousand One Hundred Eighty and Fifty Paise Only",
    );
    expect(amountInWords(0.07)).toBe("Rupees Zero and Seven Paise Only");
    // Float noise is rounded to the paisa.
    expect(amountInWords(0.1 + 0.2)).toBe("Rupees Zero and Thirty Paise Only");
  });

  it("has no wording for other currencies", () => {
    expect(amountInWords(10, "USD")).toBeNull();
  });
});

describe("formatAmount", () => {
  it("always shows paise, with Indian grouping", () => {
    expect(formatAmount(1180)).toBe("1,180.00");
    expect(formatAmount(118000.5)).toBe("1,18,000.50");
    expect(formatAmount(-0.4)).toBe("-0.40");
  });
});

describe("gstStateName / addressLines", () => {
  it("names states and lays out addresses", () => {
    expect(gstStateName("29")).toBe("Karnataka");
    expect(gstStateName("99")).toBe("99");
    expect(gstStateName(null)).toBeNull();
    expect(
      addressLines({
        line1: "12 MG Road",
        city: "Bengaluru",
        state: "Karnataka",
        pincode: "560001",
      }),
    ).toEqual(["12 MG Road", "Bengaluru, Karnataka, 560001"]);
    expect(addressLines(undefined)).toEqual([]);
  });
});

describe("invoiceFileName", () => {
  it("keeps the number readable and safe for a header", () => {
    expect(invoiceFileName("INV/26-27/0001")).toBe("INV-26-27-0001.pdf");
    expect(invoiceFileName('A "B"\r\n/1')).toBe("A-B-1.pdf");
    expect(invoiceFileName("///")).toBe("invoice.pdf");
  });
});

describe("taxSummary", () => {
  const line = (
    taxRate: number,
    taxableValue: number,
    split: { cgst?: number; sgst?: number; igst?: number; cess?: number },
    cessRate = 0,
  ) => ({ taxRate, cessRate, taxableValue, cgst: 0, sgst: 0, igst: 0, cess: 0, ...split });

  it("groups by rate, lowest first, summing in paise", () => {
    expect(
      taxSummary([
        line(18, 1000, { cgst: 90, sgst: 90 }),
        line(5, 100, { cgst: 2.5, sgst: 2.5 }),
        line(18, 0.1, { cgst: 0.01, sgst: 0.01 }),
        line(28, 100, { cgst: 14, sgst: 14, cess: 12 }, 12),
      ]),
    ).toEqual([
      {
        taxRate: 5,
        cessRate: 0,
        taxableValue: 100,
        cgst: 2.5,
        sgst: 2.5,
        igst: 0,
        cess: 0,
        totalTax: 5,
      },
      {
        taxRate: 18,
        cessRate: 0,
        taxableValue: 1000.1,
        cgst: 90.01,
        sgst: 90.01,
        igst: 0,
        cess: 0,
        totalTax: 180.02,
      },
      {
        taxRate: 28,
        cessRate: 12,
        taxableValue: 100,
        cgst: 14,
        sgst: 14,
        igst: 0,
        cess: 12,
        totalTax: 40,
      },
    ]);
  });

  it("keeps IGST apart", () => {
    expect(taxSummary([line(12, 500, { igst: 60 })])).toEqual([
      {
        taxRate: 12,
        cessRate: 0,
        taxableValue: 500,
        cgst: 0,
        sgst: 0,
        igst: 60,
        cess: 0,
        totalTax: 60,
      },
    ]);
  });
});
