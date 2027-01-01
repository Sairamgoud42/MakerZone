/**
 * Supplier schemas and helpers (FR-INV-05), shared by the supplier pages,
 * their Server Actions and /api/v1/suppliers. Client-safe. The database
 * checks every rule again (migration 20270125090000).
 */
import { z } from "zod";

import { normalisePhone } from "@/modules/customers";
import { addressSchema } from "@/modules/tenants";

/** Blank text is "not set" (null); a missing key is "unchanged". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable());

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const fields = {
  name: z
    .string({ error: "Enter the supplier's name." })
    .trim()
    .min(1, { error: "Enter the supplier's name." })
    .max(200, { error: "Use up to 200 characters." }),
  /** Blank on create: the next free SUP-1 style code. */
  code: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9/_-]{0,19}$/, { error: "Use up to 20 letters, digits, /, _ or -." }),
  ),
  contactPerson: optional(z.string().trim().max(120, { error: "Use up to 120 characters." })),
  phone: optional(
    z.string().transform((value, ctx) => {
      const phone = normalisePhone(value);
      if (!phone) {
        ctx.addIssue({
          code: "custom",
          message: "Enter a valid phone number, e.g. 98765 43210 or +44 20 7946 0958.",
        });
        return z.NEVER;
      }
      return phone;
    }),
  ),
  email: optional(
    z
      .string()
      .trim()
      .toLowerCase()
      .max(254, { error: "Use up to 254 characters." })
      .pipe(z.email({ error: "Enter a valid email address." })),
  ),
  gstin: optional(
    z.string().trim().toUpperCase().regex(GSTIN, { error: "Enter a valid 15-character GSTIN." }),
  ),
  stateCode: optional(
    z
      .string()
      .trim()
      .regex(/^[0-9]{2}$/, { error: "Use the 2-digit GST state code." }),
  ),
  address: addressSchema,
  paymentTermsDays: optional(
    z.coerce
      .number({ error: "Enter a number of days." })
      .int({ error: "Use whole days." })
      .min(0, { error: "Use 0 to 365 days." })
      .max(365, { error: "Use 0 to 365 days." }),
  ),
  notes: optional(z.string().trim().max(2000, { error: "Use up to 2000 characters." })),
  isActive: z.boolean({ error: "Choose yes or no." }),
};

/** A GSTIN's state code is its first 2 digits: filled in when blank. */
const withStateCode = <T extends { gstin?: string | null; stateCode?: string | null }>(v: T): T =>
  v.gstin && v.stateCode == null ? { ...v, stateCode: v.gstin.slice(0, 2) } : v;
const gstinMatchesState = (v: { gstin?: string | null; stateCode?: string | null }) =>
  !v.gstin || !v.stateCode || v.gstin.startsWith(v.stateCode);
const STATE_MISMATCH = {
  path: ["stateCode"],
  error: "The state code must match the GSTIN's first 2 digits.",
};

/** POST /api/v1/suppliers and the "Add supplier" form. Only the name is required. */
export const createSupplierSchema = z
  .object({
    name: fields.name,
    code: fields.code.optional(),
    contactPerson: fields.contactPerson.optional(),
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    gstin: fields.gstin.optional(),
    stateCode: fields.stateCode.optional(),
    address: fields.address.optional(),
    paymentTermsDays: fields.paymentTermsDays.optional(),
    notes: fields.notes.optional(),
    isActive: fields.isActive.optional(),
  })
  .strict()
  .transform(withStateCode)
  .refine(gstinMatchesState, STATE_MISMATCH);
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;

/** PATCH /api/v1/suppliers/{id}: any field; null or blank clears an optional one. */
export const updateSupplierSchema = z
  .object({
    name: fields.name.optional(),
    code: fields.code.optional(),
    contactPerson: fields.contactPerson.optional(),
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    gstin: fields.gstin.optional(),
    stateCode: fields.stateCode.optional(),
    address: fields.address.optional(),
    paymentTermsDays: fields.paymentTermsDays.optional(),
    notes: fields.notes.optional(),
    isActive: fields.isActive.optional(),
  })
  .strict()
  .transform(withStateCode)
  .refine(gstinMatchesState, STATE_MISMATCH)
  .refine((v) => v.code !== null, { path: ["code"], error: "Give the supplier a code." })
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

export const SUPPLIER_PAGE_SIZE = 25;

/** GET /api/v1/suppliers?q=&status=&page=&pageSize= */
export const listSuppliersQuerySchema = z.object({
  /** Name, code, contact person, phone digits, email or GSTIN. */
  q: z.string().trim().max(100, { error: "Search with up to 100 characters." }).optional(),
  /** active (default), inactive or all. */
  status: z
    .enum(["active", "inactive", "all"], { error: "Choose active, inactive or all." })
    .default("active"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(SUPPLIER_PAGE_SIZE),
});
export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;

/** 0 → "On receipt", 30 → "30 days", null → "". */
export function paymentTermsLabel(days: number | null): string {
  if (days === null) return "";
  if (days === 0) return "On receipt";
  return days === 1 ? "1 day" : `${days} days`;
}
