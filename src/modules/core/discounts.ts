/**
 * Discount schemas (FR-CORE-09): bill discounts, the approval threshold and
 * one-time approval codes. Client-safe. The database applies the discounts
 * (shared over the lines before tax) and checks approval when the invoice is
 * saved.
 */
import { z } from "zod";

const blankNumber = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v;

const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export const percentSchema = z.preprocess(
  blankNumber,
  z.coerce
    .number({ error: "Enter a percentage." })
    .min(0, { error: "Use 0 to 100%." })
    .max(100, { error: "Use 0 to 100%." })
    .refine(twoDecimals, { error: "Use at most 2 decimals." }),
);

const amountSchema = z.preprocess(
  blankNumber,
  z.coerce
    .number({ error: "Enter an amount." })
    .min(0, { error: "The amount can't be negative." })
    .max(10_000_000)
    .refine(twoDecimals, { error: "Use at most 2 decimals." }),
);

/** A discount on the whole bill, before tax: an amount or a percentage. */
export const billDiscountSchema = z.union([
  z.object({ amount: amountSchema }).strict(),
  z.object({ percent: percentSchema }).strict(),
]);
export type BillDiscountInput = z.infer<typeof billDiscountSchema>;

/** PATCH /api/v1/discount-settings. null: no limit. */
export const discountSettingsSchema = z
  .object({
    discountApprovalPercent: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      percentSchema.nullable(),
    ),
  })
  .strict();
export type DiscountSettingsInput = z.infer<typeof discountSettingsSchema>;

/** POST /api/v1/discount-approvals: a one-time code for a branch. */
export const issueApprovalSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    maxPercent: z.preprocess(
      blankNumber,
      z.coerce
        .number({ error: "Enter a percentage." })
        .gt(0, { error: "Use more than 0%." })
        .max(100, { error: "Use at most 100%." })
        .optional(),
    ),
  })
  .strict();
export type IssueApprovalInput = z.infer<typeof issueApprovalSchema>;

/** "abcd efgh" / "ABCD-EFGH" → "ABCD-EFGH" (the form shown on screen). */
export function formatApprovalCode(code: string): string {
  const raw = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}
