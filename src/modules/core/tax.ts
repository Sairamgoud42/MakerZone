/**
 * Tax configuration schemas (FR-CORE-05, §8.H), shared by the tax settings
 * page, its Server Actions and /api/v1/tax-*. Client-safe. Tax maths itself
 * happens only in the database (calculate_tax), in numeric.
 */
import { z } from "zod";

import { billDiscountSchema } from "./discounts";

export const TAX_RATE_KINDS = ["taxable", "nil_rated", "exempt", "non_gst"] as const;
export type TaxRateKind = (typeof TAX_RATE_KINDS)[number];
export const TAX_RATE_KIND_LABELS: Record<TaxRateKind, string> = {
  taxable: "Taxable",
  nil_rated: "Nil rated (0%)",
  exempt: "Exempt",
  non_gst: "Non-GST",
};

export const TAX_ROUNDING = ["line", "invoice"] as const;
export type TaxRounding = (typeof TAX_ROUNDING)[number];

/**
 * A starting set offered on the tax page (GST slabs from 22 Sep 2025). Not
 * enforced anywhere: businesses add, rename and deactivate rates freely.
 */
export const STANDARD_GST_RATES = [
  { name: "GST 5%", rate: 5, cessRate: 0, kind: "taxable" },
  { name: "GST 18%", rate: 18, cessRate: 0, kind: "taxable" },
  { name: "GST 40%", rate: 40, cessRate: 0, kind: "taxable" },
  { name: "Nil rated", rate: 0, cessRate: 0, kind: "nil_rated" },
  { name: "Exempt", rate: 0, cessRate: 0, kind: "exempt" },
] as const satisfies readonly {
  name: string;
  rate: number;
  cessRate: number;
  kind: TaxRateKind;
}[];

/** GST state codes, for the place of supply. */
export const GST_STATES: readonly { code: string; name: string }[] = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
  { code: "97", name: "Other Territory" },
];

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const blankToUndefined = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v;
/**
 * Blank or missing → `fallback`. (`.default()` would only see undefined
 * input, not a blank string turned into undefined by a preprocess.)
 */
const blankTo = (fallback: number) => (v: unknown) => blankToUndefined(v) ?? fallback;

const percent = (max: number, label: string, fallback?: number) =>
  z.preprocess(
    fallback === undefined ? blankToUndefined : blankTo(fallback),
    z.coerce
      .number({ error: `Enter the ${label}.` })
      .min(0, { error: `The ${label} can't be negative.` })
      .max(max, { error: `Use at most ${max}%.` })
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
        error: "Use at most 2 decimals.",
      }),
  );

const rateName = z
  .string({ error: "Enter a name." })
  .trim()
  .min(1, { error: "Enter a name." })
  .max(60, { error: "Use up to 60 characters." });

/** POST /api/v1/tax-rates. Taxable rates are above 0%; the other kinds are 0%. */
export const createTaxRateSchema = z
  .object({
    name: rateName,
    rate: percent(100, "GST rate"),
    cessRate: percent(400, "cess", 0),
    kind: z.enum(TAX_RATE_KINDS, { error: "Choose a kind." }).default("taxable"),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === "taxable" && v.rate <= 0) {
      ctx.addIssue({ code: "custom", path: ["rate"], message: "A taxable rate is above 0%." });
    }
    if (v.kind !== "taxable" && (v.rate !== 0 || v.cessRate !== 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["rate"],
        message: `${TAX_RATE_KIND_LABELS[v.kind]} supplies carry no tax.`,
      });
    }
  });
export type CreateTaxRateInput = z.infer<typeof createTaxRateSchema>;

/** PATCH /api/v1/tax-rates/{id}. Percentages never change: add a new rate instead. */
export const updateTaxRateSchema = z
  .object({
    name: rateName.optional(),
    isActive: z.boolean({ error: "Choose yes or no." }).optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.isActive !== undefined, {
    error: "Send at least one change.",
  });
export type UpdateTaxRateInput = z.infer<typeof updateTaxRateSchema>;

/** PATCH /api/v1/tax/settings. */
export const taxSettingsSchema = z
  .object({
    taxMode: z.enum(["exclusive", "inclusive"], { error: "Choose inclusive or exclusive." }),
    taxRounding: z.enum(TAX_ROUNDING, { error: "Choose per line or per invoice." }),
    roundOffTotal: z.boolean({ error: "Choose yes or no." }),
  })
  .partial()
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type TaxSettingsInput = z.infer<typeof taxSettingsSchema>;

const amount = z.preprocess(
  blankToUndefined,
  z.coerce.number({ error: "Enter an amount." }).min(0).max(10_000_000),
);

/** One line for POST /api/v1/tax/calculate (the billing screen's live totals). */
export const taxLineSchema = z
  .object({
    unitPrice: amount,
    qty: z.preprocess(blankTo(1), z.coerce.number().gt(0).max(100_000)),
    discount: z.preprocess(blankTo(0), z.coerce.number().min(0).max(10_000_000)),
    /** Instead of an amount: a percentage of the line. */
    discountPercent: z.preprocess(blankToUndefined, z.coerce.number().min(0).max(100).optional()),
    taxRateId: z
      .preprocess(blankToNull, z.uuid({ error: "Choose a tax rate." }).nullable())
      .default(null),
    priceIncludesTax: z.boolean().nullable().default(null),
  })
  .strict()
  .refine((l) => l.discount === 0 || l.discountPercent === undefined, {
    error: "Give a discount amount or a percentage, not both.",
  });
export type TaxLineInput = z.infer<typeof taxLineSchema>;

export const calculateTaxSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    placeOfSupply: z
      .preprocess(
        blankToNull,
        z
          .string()
          .regex(/^[0-9]{2}$/, { error: "Choose a state." })
          .nullable(),
      )
      .default(null),
    lines: z
      .array(taxLineSchema)
      .min(1, { error: "Add at least one line." })
      .max(500, { error: "Use at most 500 lines." }),
    /** A discount on the whole bill, shared over the lines before tax. */
    discount: billDiscountSchema.optional(),
  })
  .strict();
export type CalculateTaxInput = z.infer<typeof calculateTaxSchema>;

/** "18%" / "18% + 12% cess" / "Exempt". */
export function describeTaxRate(rate: {
  rate: number;
  cessRate: number;
  kind: TaxRateKind;
}): string {
  if (rate.kind !== "taxable") return TAX_RATE_KIND_LABELS[rate.kind];
  return rate.cessRate > 0 ? `${rate.rate}% + ${rate.cessRate}% cess` : `${rate.rate}%`;
}
