/**
 * Document numbering (FR-CORE-06, §8.H): how each branch numbers invoices,
 * credit notes, receipts, purchase orders (Task 13.5) and goods receipts (13.6). Client-safe; the database checks every rule
 * again and hands out the numbers (gap-free) when documents are saved.
 *
 * GST: at most 16 characters (letters, digits, / and -), unique per GSTIN per
 * financial year; branches sharing a GSTIN need their own prefix.
 */
import { z } from "zod";

export const DOCUMENT_TYPES = [
  "invoice",
  "credit_note",
  "receipt",
  "purchase_order",
  "goods_receipt",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  invoice: "Invoices",
  credit_note: "Credit notes",
  receipt: "Receipts",
  purchase_order: "Purchase orders",
  goods_receipt: "Goods receipts",
};

export const MAX_DOCUMENT_NUMBER = 16;
/** "26-27/": what including the financial year adds. */
export const FY_PART_LENGTH = 6;

/** "2026-27" → "26-27/". */
export function fyPart(financialYear: string): string {
  return `${financialYear.slice(2, 4)}-${financialYear.slice(-2)}/`;
}

/** The number a series gives for `value` in `financialYear`, e.g. "GLW/26-27/0001". */
export function formatDocumentNumber(
  series: { prefix: string; includeFy: boolean; padding: number },
  financialYear: string,
  value: number,
): string {
  const prefix = series.prefix + (series.includeFy ? fyPart(financialYear) : "");
  return prefix + String(value).padStart(series.padding, "0");
}

export const documentTypeSchema = z.enum(DOCUMENT_TYPES, { error: "Choose a document type." });

/** PATCH /api/v1/document-series/{branchId}/{docType}. */
export const documentSeriesSchema = z
  .object({
    prefix: z
      .string({ error: "Enter a prefix." })
      .trim()
      .toUpperCase()
      .min(1, { error: "Enter a prefix." })
      .max(11, { error: "Use up to 11 characters." })
      .regex(/^[A-Z0-9/-]+$/, { error: "Use letters, digits, / or -." })
      .regex(/[A-Z/-]$/, { error: "End with a letter, / or - so numbers stay unique." }),
    includeFy: z.boolean({ error: "Choose yes or no." }),
    padding: z.coerce
      .number({ error: "Enter the number of digits." })
      .int({ error: "Use a whole number." })
      .min(1, { error: "Use 1 to 10 digits." })
      .max(10, { error: "Use 1 to 10 digits." }),
    resetYearly: z.boolean({ error: "Choose yes or no." }),
  })
  .strict()
  .superRefine((v, ctx) => {
    const prefixLength = v.prefix.length + (v.includeFy ? FY_PART_LENGTH : 0);
    if (prefixLength > 12) {
      ctx.addIssue({
        code: "custom",
        path: ["prefix"],
        message: v.includeFy
          ? "With the year, use up to 6 characters."
          : "Use up to 12 characters.",
      });
    } else if (prefixLength + v.padding > MAX_DOCUMENT_NUMBER) {
      ctx.addIssue({
        code: "custom",
        path: ["padding"],
        message: `GST allows ${MAX_DOCUMENT_NUMBER} characters: use at most ${MAX_DOCUMENT_NUMBER - prefixLength} digits.`,
      });
    }
  });
export type DocumentSeriesInput = z.infer<typeof documentSeriesSchema>;
