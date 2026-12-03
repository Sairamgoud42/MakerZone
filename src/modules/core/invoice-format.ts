/**
 * Formatting shared by the invoice page and the PDF invoice (Task 6.9):
 * amounts in words (Indian numbering), the rate-wise GST summary, addresses
 * and the PDF file name. Client-safe, no I/O.
 */
import { GST_STATES } from "./tax";

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  const unit = n % 10;
  return unit ? `${TENS[Math.floor(n / 10)]} ${ONES[unit]}` : TENS[Math.floor(n / 10)];
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""]
    .filter(Boolean)
    .join(" ");
}

/** A whole number in words, Indian style: 1,25,00,000 → "One Crore Twenty Five Lakh". */
export function numberInWords(value: number): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  return [
    crore ? `${numberInWords(crore)} Crore` : "",
    lakh ? `${belowHundred(lakh)} Lakh` : "",
    thousand ? `${belowHundred(thousand)} Thousand` : "",
    n ? belowThousand(n) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * "Rupees One Thousand One Hundred Eighty and Fifty Paise Only". Other
 * currencies have no wording here (null).
 */
export function amountInWords(amount: number, currency = "INR"): string | null {
  if (currency !== "INR" || !Number.isFinite(amount)) return null;
  const paiseTotal = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `Rupees ${numberInWords(rupees)}${paise ? ` and ${numberInWords(paise)} Paise` : ""} Only`;
}

/** 1180 → "1,180.00": table amounts, under an "Amounts in ₹" note. */
export function formatAmount(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** "29" → "Karnataka"; an unknown code is shown as it is. */
export function gstStateName(code: string | null | undefined): string | null {
  return code ? (GST_STATES.find((s) => s.code === code)?.name ?? code) : null;
}

/** Address snapshot → printable lines: line 1, line 2, "City, State, PIN". */
export function addressLines(address: Record<string, string> | undefined | null): string[] {
  if (!address) return [];
  const cityLine = [address.city, address.state, address.pincode].filter(Boolean).join(", ");
  return [address.line1, address.line2, cityLine].filter((l): l is string => Boolean(l));
}

/** "INV/26-27/0001" → "INV-26-27-0001.pdf". */
export function invoiceFileName(invoiceNumber: string): string {
  const safe = invoiceNumber
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  return `${safe || "invoice"}.pdf`;
}

export interface TaxableLine {
  taxRate: number;
  cessRate: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
}

export interface TaxSummaryRow {
  taxRate: number;
  cessRate: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  totalTax: number;
}

/**
 * Lines grouped by GST rate (and cess rate), lowest rate first: the summary
 * a tax invoice shows under its items. Sums in paise, so no float drift.
 */
export function taxSummary(lines: readonly TaxableLine[]): TaxSummaryRow[] {
  const paise = (n: number) => Math.round(n * 100);
  const groups = new Map<string, TaxSummaryRow>();
  for (const l of lines) {
    const key = `${l.taxRate}|${l.cessRate}`;
    const row = groups.get(key) ?? {
      taxRate: l.taxRate,
      cessRate: l.cessRate,
      taxableValue: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      totalTax: 0,
    };
    row.taxableValue += paise(l.taxableValue);
    row.cgst += paise(l.cgst);
    row.sgst += paise(l.sgst);
    row.igst += paise(l.igst);
    row.cess += paise(l.cess);
    groups.set(key, row);
  }
  return [...groups.values()]
    .sort((a, b) => a.taxRate - b.taxRate || a.cessRate - b.cessRate)
    .map((r) => ({
      ...r,
      taxableValue: r.taxableValue / 100,
      cgst: r.cgst / 100,
      sgst: r.sgst / 100,
      igst: r.igst / 100,
      cess: r.cess / 100,
      totalTax: (r.cgst + r.sgst + r.igst + r.cess) / 100,
    }));
}
