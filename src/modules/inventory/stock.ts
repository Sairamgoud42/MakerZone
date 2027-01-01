/**
 * Warehouses and stock schemas and helpers (FR-INV-02, FR-INV-03, FR-INV-08,
 * FR-INV-13), shared by the stock and warehouse pages, their Server Actions and
 * /api/v1/warehouses, /api/v1/stock-balances, /api/v1/inventory-transactions,
 * /api/v1/opening-stock and /api/v1/inventory-settings. Client-safe. The
 * database checks every rule again (migration 20270123090000).
 */
import { z } from "zod";

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** "1,250.5" → 1250.5. Blank is missing. */
const numberText = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v;

/** Above 0, up to 100 crore, at most 3 decimals (kilograms, litres, metres). */
const quantity = z.preprocess(
  numberText,
  z.coerce
    .number({ error: "Enter a quantity." })
    .gt(0, { error: "Enter a quantity above 0." })
    .max(1_000_000_000, { error: "Enter at most 1,00,00,00,000." })
    .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, {
      error: "Use at most 3 decimals.",
    }),
);

/** What one unit cost: 0 to 1 crore, at most 2 decimals. */
const unitCost = z.preprocess(
  numberText,
  z.coerce
    .number({ error: "Enter the cost." })
    .min(0, { error: "The cost can't be negative." })
    .max(10_000_000, { error: "Enter at most 1,00,00,000." })
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
      error: "Use at most 2 decimals.",
    }),
);

// ── Warehouses ─────────────────────────────────────────────────────────────

const warehouseName = z
  .string({ error: "Enter a name." })
  .trim()
  .min(1, { error: "Enter a name." })
  .max(60, { error: "Use up to 60 characters." });

/** MAIN, WH-2, GODOWN: up to 12 letters, digits or dashes, kept in capitals. */
const warehouseCode = z.preprocess(
  blankToUndefined,
  z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(
      z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,11}$/, {
        error: "Use up to 12 letters, digits or dashes.",
      }),
    )
    .optional(),
);

/** POST /api/v1/warehouses. No code: WH-1, WH-2, … The first of a branch is its default. */
export const createWarehouseSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    name: warehouseName,
    code: warehouseCode,
    isDefault: z.boolean().optional(),
  })
  .strict();
export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;

/**
 * PATCH /api/v1/warehouses/{id}. The branch stays. isDefault: true makes it the
 * branch's default (a branch always has one, so false is refused).
 */
export const updateWarehouseSchema = z
  .object({
    name: warehouseName.optional(),
    code: warehouseCode,
    isDefault: z.literal(true, { error: "Make another warehouse the default instead." }).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { error: "Nothing to change." });
export type UpdateWarehouseInput = z.infer<typeof updateWarehouseSchema>;

/** PATCH /api/v1/inventory-settings (FR-INV-13). */
export const inventorySettingsSchema = z
  .object({
    allowNegativeStock: z.boolean({ error: "Choose on or off." }),
  })
  .strict();
export type InventorySettingsInput = z.infer<typeof inventorySettingsSchema>;

// ── Opening stock ──────────────────────────────────────────────────────────

export const OPENING_STOCK_MAX_LINES = 200;

const openingLine = z
  .object({
    variantId: z.uuid({ error: "Choose a product." }),
    quantity,
    /** Blank: the variant's purchase price, else 0. */
    unitCost: z.preprocess(blankToUndefined, unitCost.optional()),
  })
  .strict();

/**
 * POST /api/v1/opening-stock: what a warehouse holds when the business starts
 * using Inventory. An item once per entry, and only one with no movements at
 * the warehouse yet.
 */
export const openingStockSchema = z
  .object({
    warehouseId: z.uuid({ error: "Choose a warehouse." }),
    note: z.preprocess(
      blankToUndefined,
      z.string().trim().max(500, { error: "Use up to 500 characters." }).optional(),
    ),
    lines: z
      .array(openingLine)
      .min(1, { error: "Add at least one item." })
      .max(OPENING_STOCK_MAX_LINES, {
        error: `Add up to ${OPENING_STOCK_MAX_LINES} items at a time.`,
      }),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: "custom",
          path: ["lines", index, "variantId"],
          message: "This item is already in the list.",
        });
      }
      seen.add(line.variantId);
    });
  });
export type OpeningStockInput = z.infer<typeof openingStockSchema>;

// ── Reading stock ──────────────────────────────────────────────────────────

const optionalUuid = (error: string) =>
  z.preprocess(blankToUndefined, z.uuid({ error }).optional());

/** GET /api/v1/stock-balances?warehouseId=&q=&low=true */
export const listStockQuerySchema = z.object({
  warehouseId: optionalUuid("Choose a warehouse."),
  /** Product name, brand or SKU, or the exact barcode. */
  q: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  /** Only items at or below their minimum stock. */
  low: z
    .preprocess((v) => (v === "true" || v === true ? true : undefined), z.literal(true).optional())
    .optional(),
});
export type ListStockQuery = z.infer<typeof listStockQuerySchema>;

export const STOCK_LEDGER_PAGE_SIZE = 50;

/** GET /api/v1/inventory-transactions?warehouseId=&variantId=&before=&limit= (newest first). */
export const listStockLedgerQuerySchema = z.object({
  warehouseId: optionalUuid("Choose a warehouse."),
  variantId: optionalUuid("Choose a product."),
  /** The ledger position to continue before (nextBefore of the previous page). */
  before: z.preprocess(blankToUndefined, z.coerce.number().int().positive().optional()),
  limit: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(200).default(STOCK_LEDGER_PAGE_SIZE),
  ),
});
export type ListStockLedgerQuery = z.input<typeof listStockLedgerQuerySchema>;

// ── Labels ─────────────────────────────────────────────────────────────────

export const TXN_TYPES = [
  "opening",
  "grn",
  "issue",
  "sale",
  "return",
  "adjust",
  "transfer_out",
  "transfer_in",
] as const;
export type TxnType = (typeof TXN_TYPES)[number];

export const TXN_TYPE_LABELS: Record<TxnType, string> = {
  opening: "Opening stock",
  grn: "Goods received",
  issue: "Issued",
  sale: "Sold",
  return: "Returned",
  adjust: "Adjustment",
  transfer_out: "Transferred out",
  transfer_in: "Transferred in",
};

/** "Opening stock"; an unknown type as it is. */
export function txnTypeLabel(type: string): string {
  return TXN_TYPE_LABELS[type as TxnType] ?? type;
}

/** At or below the minimum stock (none set: never low). */
export function isLowStock(onHand: number, minStock: number | null): boolean {
  return minStock !== null && onHand <= minStock;
}

/** What the stock is worth at its average cost, to the paisa. */
export function stockValue(onHand: number, avgCost: number): number {
  return Math.round(onHand * avgCost * 100) / 100;
}

/** The quantity and cost rules, for the module's other documents (purchase orders). */
export const stockQuantitySchema = quantity;
export const stockUnitCostSchema = unitCost;
