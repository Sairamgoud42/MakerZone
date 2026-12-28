/**
 * Invoice schemas (FR-CORE-06), shared by the invoice pages, their Server
 * Actions and /api/v1/invoices. Client-safe. Amounts are computed by the
 * database (GST engine); these only validate what is sent.
 */
import { z } from "zod";

import { billDiscountSchema } from "./discounts";

export const INVOICE_STATUSES = ["unpaid", "partially_paid", "paid", "cancelled"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  unpaid: "Unpaid",
  partially_paid: "Partly paid",
  paid: "Paid",
  cancelled: "Cancelled",
};

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
/** Blank text → undefined (commas kept). */
const blankText = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
/** Blank → undefined; "1,299.50" → "1299.50". */
const blankNumber = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v;
/**
 * `.optional()` goes inside the preprocess: outside, it would only see the
 * original blank string, and the inner schema would then get undefined.
 */
const optionalText = <T extends z.ZodType>(schema: T) => z.preprocess(blankText, schema.optional());
const optionalNumber = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankNumber, schema.optional());
const optionalUuid = (message: string) =>
  z.preprocess(blankToNull, z.uuid({ error: message }).nullable().optional());
const optionalAmount = optionalNumber(z.coerce.number().min(0).max(10_000_000));

/** Nothing but these fields is set. */
const onlyFields = (line: Record<string, unknown>, fields: readonly string[]) =>
  Object.entries(line).every(
    ([key, value]) => fields.includes(key) || value === undefined || value === null,
  );

/**
 * A line: a service from the catalogue (description, price, tax rate and SAC
 * default from it), a package (qty and who did each of its services, nothing
 * else: it becomes one line per service), a membership sold to the bill's
 * customer, or a custom item with a description and price. A service with
 * customerMembershipId uses sessions the customer paid for before: no charge.
 */

export const invoiceLineSchema = z
  .object({
    serviceId: optionalUuid("Choose a service."),
    packageId: optionalUuid("Choose a package."),
    /** Packages: who did each of its services, in order (null: not said). */
    staffIds: z
      .array(z.uuid({ error: "Choose a staff member." }).nullable())
      .max(20, { error: "A package has at most 20 services." })
      .optional(),
    /** Sells this membership (one per line). */
    membershipId: optionalUuid("Choose a membership."),
    /** Uses sessions of this membership of the customer. */
    customerMembershipId: optionalUuid("Choose the customer's membership."),
    description: optionalText(z.string().trim().max(200)),
    qty: optionalNumber(z.coerce.number().gt(0).max(100_000)),
    unitPrice: optionalAmount,
    /** An amount off this line… */
    discount: optionalAmount,
    /** …or a percentage of it (not both). */
    discountPercent: optionalNumber(z.coerce.number().min(0).max(100)),
    taxRateId: optionalUuid("Choose a tax rate."),
    priceIncludesTax: z.boolean().nullable().optional(),
    hsnSac: optionalText(
      z
        .string()
        .trim()
        .regex(/^[0-9]{4,8}$/, { error: "Use a 4–8 digit code." }),
    ),
    staffId: optionalUuid("Choose a staff member."),
  })
  .strict()
  .refine(
    (l) =>
      l.packageId ||
      l.membershipId ||
      l.serviceId ||
      l.customerMembershipId ||
      (l.description && l.unitPrice !== undefined),
    { error: "Choose a service, or describe the item and give its price." },
  )
  .refine((l) => !l.packageId || onlyFields(l, ["packageId", "qty", "staffIds"]), {
    error: "A package takes only a quantity and who did each service.",
  })
  .refine(
    (l) =>
      !l.membershipId ||
      ((l.qty ?? 1) === 1 &&
        onlyFields(l, ["membershipId", "qty", "discount", "discountPercent", "staffId"])),
    { error: "Sell one membership per line; it takes only a discount and who sold it." },
  )
  .refine(
    (l) =>
      !l.customerMembershipId ||
      (l.serviceId && onlyFields(l, ["customerMembershipId", "serviceId", "qty", "staffId"])),
    { error: "A session takes only its service, how many, and who did it." },
  )
  .refine((l) => l.packageId || l.staffIds === undefined, {
    error: "Only a package takes a list of staff.",
  })
  .refine((l) => l.discount === undefined || l.discountPercent === undefined, {
    error: "Give a discount amount or a percentage, not both.",
  });
export type InvoiceLineInput = z.infer<typeof invoiceLineSchema>;

/** A GSTIN: state code, PAN, entity number, Z, check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** POST /api/v1/invoices. */
export const createInvoiceSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    customerId: optionalUuid("Choose a customer."),
    billTo: z
      .object({
        name: z.string().trim().max(200).optional(),
        phone: z.string().trim().max(20).optional(),
        email: z.string().trim().max(254).optional(),
      })
      .strict()
      .optional(),
    buyerGstin: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().toUpperCase() || undefined : v),
      z.string().regex(GSTIN_PATTERN, { error: "Enter a valid 15-character GSTIN." }).optional(),
    ),
    placeOfSupply: optionalText(
      z
        .string()
        .trim()
        .regex(/^[0-9]{2}$/, { error: "Choose a state." }),
    ),
    lines: z
      .array(invoiceLineSchema)
      .min(1, { error: "Add at least one line." })
      .max(500, { error: "Use at most 500 lines." }),
    notes: optionalText(z.string().trim().max(1000)),
    idempotencyKey: z.string().trim().min(1).max(100).optional(),
    /** A discount on the whole bill, shared over the lines before tax. */
    discount: billDiscountSchema.optional(),
    /** Needed when the bill's discount is above the business's limit. */
    discountApprovalCode: optionalText(z.string().trim().max(20)),
  })
  .strict();
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

export const cancelInvoiceSchema = z
  .object({
    reason: z
      .string({ error: "Give a reason for cancelling." })
      .trim()
      .min(1, { error: "Give a reason for cancelling." })
      .max(500, { error: "Use up to 500 characters." }),
  })
  .strict();
export type CancelInvoiceInput = z.infer<typeof cancelInvoiceSchema>;

export const INVOICE_PAGE_SIZE = 25;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use YYYY-MM-DD." });

/** GET /api/v1/invoices?branchId=&status=&customerId=&from=&to=&q=&page= */
export const listInvoicesQuerySchema = z.object({
  branchId: z.uuid().optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  customerId: z.uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** Part of the invoice number. */
  q: z.string().trim().max(16).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(INVOICE_PAGE_SIZE),
});
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
