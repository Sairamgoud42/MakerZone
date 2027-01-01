/**
 * Goods receipt schemas (FR-INV-04), shared by the goods receipt pages, their
 * Server Action and /api/v1/goods-receipts. Client-safe. The database checks
 * every rule again and moves the stock (migration 20270127090000).
 */
import { z } from "zod";

import { stockQuantitySchema, stockUnitCostSchema } from "./stock";

export const GOODS_RECEIPT_MAX_LINES = 200;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const lineSchema = z
  .object({
    variantId: z.uuid({ error: "Choose a product." }),
    quantity: stockQuantitySchema,
    /** Before GST. Blank: the order line's cost, else the item's purchase price. */
    unitCost: z.preprocess(blankToUndefined, stockUnitCostSchema.optional()),
  })
  .strict();
export type GoodsReceiptLineInput = z.infer<typeof lineSchema>;

/**
 * POST /api/v1/goods-receipts: against an approved order (purchaseOrderId:
 * its supplier and warehouse), or direct (supplierId and warehouseId).
 */
export const createGoodsReceiptSchema = z
  .object({
    purchaseOrderId: z.preprocess(
      blankToUndefined,
      z.uuid({ error: "Choose a purchase order." }).optional(),
    ),
    supplierId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a supplier." }).optional()),
    warehouseId: z.preprocess(
      blankToUndefined,
      z.uuid({ error: "Choose where the goods arrived." }).optional(),
    ),
    /** No date: today. */
    receivedDate: z.preprocess(
      blankToUndefined,
      z.iso.date({ error: "Choose the date the goods arrived." }).optional(),
    ),
    /** The supplier's delivery challan or bill number. */
    supplierRef: z.preprocess(
      blankToNull,
      z.string().trim().max(60, { error: "Use up to 60 characters." }).nullable().optional(),
    ),
    notes: z.preprocess(
      blankToNull,
      z.string().trim().max(2000, { error: "Use up to 2000 characters." }).nullable().optional(),
    ),
    lines: z
      .array(lineSchema, { error: "Add at least one item." })
      .min(1, { error: "Add at least one item." })
      .max(GOODS_RECEIPT_MAX_LINES, { error: `Add up to ${GOODS_RECEIPT_MAX_LINES} items.` })
      .superRefine((items, ctx) => {
        const seen = new Set<string>();
        items.forEach((item, index) => {
          if (seen.has(item.variantId)) {
            ctx.addIssue({
              code: "custom",
              path: [index, "variantId"],
              message: "This item is already in the list.",
            });
          }
          seen.add(item.variantId);
        });
      }),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.purchaseOrderId) return;
    if (!v.supplierId) {
      ctx.addIssue({ code: "custom", path: ["supplierId"], message: "Choose a supplier." });
    }
    if (!v.warehouseId) {
      ctx.addIssue({
        code: "custom",
        path: ["warehouseId"],
        message: "Choose where the goods arrived.",
      });
    }
  });
export type CreateGoodsReceiptInput = z.infer<typeof createGoodsReceiptSchema>;

export const GOODS_RECEIPT_PAGE_SIZE = 25;

/** GET /api/v1/goods-receipts?purchaseOrderId=&supplierId=&warehouseId=&q=&page=&pageSize= */
export const listGoodsReceiptsQuerySchema = z.object({
  purchaseOrderId: z.preprocess(
    blankToUndefined,
    z.uuid({ error: "Choose a purchase order." }).optional(),
  ),
  supplierId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a supplier." }).optional()),
  warehouseId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a warehouse." }).optional()),
  /** Part of the number or the supplier's reference. */
  q: z.string().trim().max(60, { error: "Search with up to 60 characters." }).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(GOODS_RECEIPT_PAGE_SIZE),
});
export type ListGoodsReceiptsQuery = z.infer<typeof listGoodsReceiptsQuerySchema>;

/** What is still to come on an order line (never below 0). */
export function remainingQuantity(line: { quantity: number; qtyReceived: number }): number {
  return Math.max(0, Math.round((line.quantity - line.qtyReceived) * 1000) / 1000);
}
