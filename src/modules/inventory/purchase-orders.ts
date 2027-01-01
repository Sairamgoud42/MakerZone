/**
 * Purchase order schemas and helpers (FR-INV-05), shared by the purchase
 * order pages, their Server Actions and /api/v1/purchase-orders. Client-safe.
 * The database checks every rule again and works out the totals (migration
 * 20270126090000); estimatePurchaseOrder shows the same numbers while typing.
 */
import { z } from "zod";

import { stockQuantitySchema, stockUnitCostSchema } from "./stock";

export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "approved",
  "partially_received",
  "received",
  "cancelled",
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];
export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  partially_received: "Partly received",
  received: "Received",
  cancelled: "Cancelled",
};
/** Still to be received (or approved): what "open" means in the list. */
export const OPEN_PURCHASE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  "draft",
  "approved",
  "partially_received",
];

export const PURCHASE_ORDER_MAX_LINES = 200;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const date = (error: string) => z.iso.date({ error });

const lineSchema = z
  .object({
    variantId: z.uuid({ error: "Choose a product." }),
    quantity: stockQuantitySchema,
    /** Before GST. Blank: the item's purchase price. */
    unitCost: z.preprocess(blankToUndefined, stockUnitCostSchema.optional()),
    /** Missing: the product's GST rate; null: no GST. */
    taxRateId: z.preprocess(
      blankToNull,
      z.uuid({ error: "Choose a tax rate." }).nullable().optional(),
    ),
  })
  .strict();
export type PurchaseOrderLineInput = z.infer<typeof lineSchema>;

const lines = z
  .array(lineSchema, { error: "Add at least one item." })
  .min(1, { error: "Add at least one item." })
  .max(PURCHASE_ORDER_MAX_LINES, { error: `Add up to ${PURCHASE_ORDER_MAX_LINES} items.` })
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
  });

const fields = {
  supplierId: z.uuid({ error: "Choose a supplier." }),
  warehouseId: z.uuid({ error: "Choose where the goods go." }),
  orderDate: z.preprocess(blankToUndefined, date("Choose the order date.").optional()),
  expectedDate: z.preprocess(blankToNull, date("Choose the expected date.").nullable().optional()),
  notes: z.preprocess(
    blankToNull,
    z.string().trim().max(2000, { error: "Use up to 2000 characters." }).nullable().optional(),
  ),
  lines,
};

const expectedAfterOrdered = {
  check: (v: { orderDate?: string; expectedDate?: string | null }) =>
    !v.orderDate || !v.expectedDate || v.expectedDate >= v.orderDate,
  options: { path: ["expectedDate"], error: "The expected date can't be before the order date." },
};

/** POST /api/v1/purchase-orders: a draft. No order date: today. */
export const createPurchaseOrderSchema = z
  .object(fields)
  .strict()
  .refine(expectedAfterOrdered.check, expectedAfterOrdered.options);
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

/** PATCH /api/v1/purchase-orders/{id}: a draft's fields; lines replace them all. */
export const updatePurchaseOrderSchema = z
  .object({
    supplierId: fields.supplierId.optional(),
    warehouseId: fields.warehouseId.optional(),
    orderDate: fields.orderDate,
    expectedDate: fields.expectedDate,
    notes: fields.notes,
    lines: lines.optional(),
  })
  .strict()
  .refine(expectedAfterOrdered.check, expectedAfterOrdered.options)
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

/** POST /api/v1/purchase-orders/{id}/cancel */
export const cancelPurchaseOrderSchema = z
  .object({
    reason: z.preprocess(
      blankToUndefined,
      z.string().trim().max(500, { error: "Use up to 500 characters." }).optional(),
    ),
  })
  .strict();
export type CancelPurchaseOrderInput = z.infer<typeof cancelPurchaseOrderSchema>;

export const PURCHASE_ORDER_PAGE_SIZE = 25;

/** GET /api/v1/purchase-orders?status=&supplierId=&warehouseId=&q=&page=&pageSize= */
export const listPurchaseOrdersQuerySchema = z.object({
  /** open (default): draft, approved or partly received; all; or one status. */
  status: z
    .enum(["open", "all", ...PURCHASE_ORDER_STATUSES], { error: "Choose a status." })
    .default("open"),
  supplierId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a supplier." }).optional()),
  warehouseId: z.preprocess(blankToUndefined, z.uuid({ error: "Choose a warehouse." }).optional()),
  /** Part of the number. */
  q: z.string().trim().max(40, { error: "Search with up to 40 characters." }).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(PURCHASE_ORDER_PAGE_SIZE),
});
export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersQuerySchema>;

// ── The GST estimate (as the database works it out) ────────────────────────

export type Supply = "intra" | "inter" | null;

/**
 * A supplier without a GSTIN charges no GST (null); one in the branch's state
 * (or either state unknown) CGST + SGST; one in another state IGST.
 */
export function supplyFor(
  supplier: { gstin: string | null; stateCode: string | null },
  branchStateCode: string | null,
): Supply {
  if (!supplier.gstin) return null;
  if (!supplier.stateCode || !branchStateCode || supplier.stateCode === branchStateCode) {
    return "intra";
  }
  return "inter";
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface EstimateLine {
  quantity: number;
  unitCost: number;
  /** % */
  taxRate: number;
  cessRate: number;
}

export interface PurchaseOrderEstimate {
  lines: { amount: number; tax: number; total: number }[];
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  tax: number;
  total: number;
}

/** Each line rounded to paise, as write_purchase_order_lines does. */
export function estimatePurchaseOrder(
  items: readonly EstimateLine[],
  supply: Supply,
): PurchaseOrderEstimate {
  const result: PurchaseOrderEstimate = {
    lines: [],
    subtotal: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    cess: 0,
    tax: 0,
    total: 0,
  };
  for (const item of items) {
    const rate = supply ? item.taxRate : 0;
    const cessRate = supply ? item.cessRate : 0;
    const amount = round2(item.quantity * item.unitCost);
    const half = supply === "intra" ? round2((amount * rate) / 200) : 0;
    const igst = supply === "inter" ? round2((amount * rate) / 100) : 0;
    const cess = round2((amount * cessRate) / 100);
    const tax = round2(2 * half + igst + cess);
    result.lines.push({ amount, tax, total: round2(amount + tax) });
    result.subtotal = round2(result.subtotal + amount);
    result.cgst = round2(result.cgst + half);
    result.sgst = round2(result.sgst + half);
    result.igst = round2(result.igst + igst);
    result.cess = round2(result.cess + cess);
  }
  result.tax = round2(result.cgst + result.sgst + result.igst + result.cess);
  result.total = round2(result.subtotal + result.tax);
  return result;
}
