/**
 * Product catalogue schemas and helpers (FR-CORE-04, FR-INV-01), shared by the
 * products pages, their Server Actions and /api/v1/products,
 * /api/v1/product-categories and /api/v1/product-variants. Client-safe. The
 * database checks every rule again (migration 20270122090000).
 */
import { z } from "zod";

import { money } from "./catalog";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());

/**
 * GST unit quantity codes (UQC) a product is counted in, as the HSN summary of
 * the returns uses them. The same list as the products_unit_check constraint.
 */
export const PRODUCT_UNITS = {
  PCS: "Pieces",
  NOS: "Numbers",
  BOX: "Boxes",
  PAC: "Packs",
  SET: "Sets",
  PRS: "Pairs",
  DOZ: "Dozens",
  BTL: "Bottles",
  TUB: "Tubes",
  CAN: "Cans",
  BAG: "Bags",
  CTN: "Cartons",
  ROL: "Rolls",
  KGS: "Kilograms",
  GMS: "Grams",
  LTR: "Litres",
  MLT: "Millilitres",
  MTR: "Metres",
  CMS: "Centimetres",
  SQM: "Square metres",
  SQF: "Square feet",
  UNT: "Units",
  OTH: "Other",
} as const;
export type ProductUnit = keyof typeof PRODUCT_UNITS;
const UNIT_CODES = Object.keys(PRODUCT_UNITS) as [ProductUnit, ...ProductUnit[]];

/** 0 – 100 crore, up to 3 decimals (kilograms, litres, metres). Blank is missing. */
const quantity = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v),
  z.coerce
    .number({ error: "Enter a quantity." })
    .min(0, { error: "The quantity can't be negative." })
    .max(1_000_000_000, { error: "Enter at most 1,00,00,00,000." })
    .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, {
      error: "Use at most 3 decimals.",
    }),
);

// ── Categories ─────────────────────────────────────────────────────────────

const categoryName = z
  .string({ error: "Enter a name." })
  .trim()
  .min(1, { error: "Enter a name." })
  .max(60, { error: "Use up to 60 characters." });

/** POST /api/v1/product-categories: a category, or a subcategory of one (parentId). */
export const createProductCategorySchema = z
  .object({
    name: categoryName,
    parentId: optional(z.uuid({ error: "Choose a category." })).optional(),
  })
  .strict();
export type CreateProductCategoryInput = z.infer<typeof createProductCategorySchema>;

/** PATCH /api/v1/product-categories/{id}. parentId null: a top-level category. */
export const updateProductCategorySchema = z
  .object({
    name: categoryName.optional(),
    sort: z.number().int().min(0).max(10000).optional(),
    parentId: optional(z.uuid({ error: "Choose a category." })).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateProductCategoryInput = z.infer<typeof updateProductCategorySchema>;

// ── Variants ───────────────────────────────────────────────────────────────

/** Options that set a variant apart: up to 3 names and values, e.g. { Size: "M" }. */
export const variantAttributesSchema = z
  .record(z.string(), z.string({ error: "Give each option a value." }))
  .transform((attrs) =>
    Object.fromEntries(Object.entries(attrs).map(([name, value]) => [name.trim(), value.trim()])),
  )
  .refine((attrs) => Object.keys(attrs).length <= 3, { error: "Use up to 3 options." })
  .refine((attrs) => Object.keys(attrs).every((name) => name.length >= 1 && name.length <= 30), {
    error: "Option names are 1 to 30 characters.",
  })
  .refine(
    (attrs) => Object.values(attrs).every((value) => value.length >= 1 && value.length <= 40),
    { error: "Option values are 1 to 40 characters." },
  );
export type VariantAttributes = z.infer<typeof variantAttributesSchema>;

const sku = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/, {
    error: "Use up to 40 letters, digits, dots, dashes or slashes.",
  });

const variantFields = {
  attributes: variantAttributesSchema,
  /** Blank on create: the next free SKU-00001 style code. */
  sku: optional(sku),
  barcode: optional(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._/-]{4,48}$/, { error: "Use the 4–48 character code on the pack." }),
  ),
  purchasePrice: optional(money),
  sellingPrice: money,
  mrp: optional(money),
  minStock: optional(quantity),
  reorderQty: optional(quantity),
};

const notAboveMrp = (v: { sellingPrice?: number | null; mrp?: number | null }) =>
  v.mrp == null || v.sellingPrice == null || v.sellingPrice <= v.mrp;
const mrpIssue = { path: ["sellingPrice"], error: "The selling price can't be above the MRP." };

const variantObject = z.object({
  attributes: variantFields.attributes.default({}),
  sku: variantFields.sku.optional(),
  barcode: variantFields.barcode.optional(),
  purchasePrice: variantFields.purchasePrice.optional(),
  sellingPrice: variantFields.sellingPrice,
  mrp: variantFields.mrp.optional(),
  minStock: variantFields.minStock.optional(),
  reorderQty: variantFields.reorderQty.optional(),
});

/** One variant, as a new product or POST /api/v1/product-variants takes it. */
export const productVariantSchema = variantObject.strict().refine(notAboveMrp, mrpIssue);
export type ProductVariantInput = z.infer<typeof productVariantSchema>;

/** POST /api/v1/product-variants: a variant added to a product. */
export const createProductVariantSchema = variantObject
  .extend({ productId: z.uuid({ error: "Choose a product." }) })
  .strict()
  .refine(notAboveMrp, mrpIssue);
export type CreateProductVariantInput = z.infer<typeof createProductVariantSchema>;

/** PATCH /api/v1/product-variants/{id}: any field; the SKU and selling price stay set. */
export const updateProductVariantSchema = z
  .object({
    attributes: variantFields.attributes.optional(),
    sku: sku.optional(),
    barcode: variantFields.barcode.optional(),
    purchasePrice: variantFields.purchasePrice.optional(),
    sellingPrice: variantFields.sellingPrice.optional(),
    mrp: variantFields.mrp.optional(),
    minStock: variantFields.minStock.optional(),
    reorderQty: variantFields.reorderQty.optional(),
    sort: z.number().int().min(0).max(10000).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  })
  .refine(notAboveMrp, mrpIssue);
export type UpdateProductVariantInput = z.infer<typeof updateProductVariantSchema>;

// ── Products ───────────────────────────────────────────────────────────────

const productFields = {
  name: z
    .string({ error: "Enter the product name." })
    .trim()
    .min(1, { error: "Enter the product name." })
    .max(120, { error: "Use up to 120 characters." }),
  brand: optional(z.string().trim().max(60, { error: "Use up to 60 characters." })),
  categoryId: optional(z.uuid({ error: "Choose a category." })),
  description: optional(z.string().trim().max(2000, { error: "Use up to 2000 characters." })),
  unit: z.enum(UNIT_CODES, { error: "Choose a unit." }),
  hsnCode: optional(
    z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, { error: "Use the 4–8 digit HSN code, e.g. 3305." }),
  ),
  taxRateId: optional(z.uuid({ error: "Choose a tax rate." })),
  /** null: the business default (prices include / exclude tax). */
  priceIncludesTax: z.boolean({ error: "Choose yes or no." }).nullable(),
};

/** Several variants each need options, with the same names; SKUs and barcodes differ. */
function checkVariants(variants: ProductVariantInput[], ctx: z.RefinementCtx) {
  const names = (v: ProductVariantInput) => Object.keys(v.attributes).sort().join(",");
  if (variants.length > 1) {
    if (variants.some((v) => Object.keys(v.attributes).length === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["variants"],
        message: "Give each variant its options, e.g. Size: M.",
      });
    } else if (new Set(variants.map(names)).size > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["variants"],
        message: "Give every variant the same option names, e.g. Size and Colour.",
      });
    }
  }
  const repeated = (values: (string | null | undefined)[]) => {
    const given = values.filter((v): v is string => !!v).map((v) => v.toLowerCase());
    return new Set(given).size !== given.length;
  };
  if (repeated(variants.map((v) => v.sku))) {
    ctx.addIssue({ code: "custom", path: ["variants"], message: "Give each variant its own SKU." });
  }
  if (repeated(variants.map((v) => v.barcode))) {
    ctx.addIssue({
      code: "custom",
      path: ["variants"],
      message: "Give each variant its own barcode.",
    });
  }
  if (
    new Set(variants.map((v) => JSON.stringify(Object.entries(v.attributes).sort()))).size !==
    variants.length
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["variants"],
      message: "Two variants have the same options.",
    });
  }
}

/** POST /api/v1/products and the "Add product" form: the product and its variants. */
export const createProductSchema = z
  .object({
    name: productFields.name,
    brand: productFields.brand.optional(),
    categoryId: productFields.categoryId.optional(),
    description: productFields.description.optional(),
    unit: productFields.unit.default("PCS"),
    hsnCode: productFields.hsnCode.optional(),
    taxRateId: productFields.taxRateId.optional(),
    priceIncludesTax: productFields.priceIncludesTax.optional(),
    variants: z
      .array(productVariantSchema)
      .min(1, { error: "Add at least one variant." })
      .max(100, { error: "Use up to 100 variants." }),
  })
  .strict()
  .superRefine((v, ctx) => checkVariants(v.variants, ctx));
export type CreateProductInput = z.infer<typeof createProductSchema>;

/** PATCH /api/v1/products/{id}: the product's own fields (variants change on their own). */
export const updateProductSchema = z
  .object({
    name: productFields.name.optional(),
    brand: productFields.brand.optional(),
    categoryId: productFields.categoryId.optional(),
    description: productFields.description.optional(),
    unit: productFields.unit.optional(),
    hsnCode: productFields.hsnCode.optional(),
    taxRateId: productFields.taxRateId.optional(),
    priceIncludesTax: productFields.priceIncludesTax.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

/** GET /api/v1/products?q=&categoryId= (q: name, brand, SKU or barcode). */
export const listProductsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: z.uuid({ error: "Choose a category." }).optional(),
});
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

/** GET /api/v1/product-variants?productId=&q=&barcode= (barcode: exact, for scanners). */
export const listProductVariantsQuerySchema = z.object({
  productId: z.uuid({ error: "Choose a product." }).optional(),
  q: z.string().trim().max(100).optional(),
  barcode: z.string().trim().max(48).optional(),
});
export type ListProductVariantsQuery = z.infer<typeof listProductVariantsQuerySchema>;

// ── Display ────────────────────────────────────────────────────────────────

/** { Size: "M", Colour: "Red" } → "M / Red"; a product's only variant → "". */
export function variantLabel(attributes: Readonly<Record<string, string>>): string {
  return Object.values(attributes).join(" / ");
}

/** "Bottles (BTL)" */
export function unitLabel(unit: string): string {
  const name = PRODUCT_UNITS[unit as ProductUnit];
  return name ? `${name} (${unit})` : unit;
}

/** 12 → "12", 2.5 → "2.5", 1250.125 → "1,250.125" (Indian grouping). */
export function formatQuantity(quantity: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(quantity);
}

/** Prices of the variants: "₹450" or "₹199 – ₹799". */
export function priceRange(prices: readonly number[], format: (amount: number) => string): string {
  if (prices.length === 0) return "";
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? format(low) : `${format(low)} – ${format(high)}`;
}
