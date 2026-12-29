/**
 * Customer schemas (FR-CORE-01, FR-CRM-01), shared by the customer pages,
 * their Server Actions and /api/v1/customers. Client-safe. The database
 * checks every rule again.
 */
import { z } from "zod";

import { addressSchema } from "@/modules/tenants";

export const GENDERS = ["female", "male", "other"] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_LABELS: Record<Gender, string> = {
  female: "Female",
  male: "Male",
  other: "Other",
};

export const CUSTOMER_SOURCES = ["manual", "import", "booking", "store", "pos"] as const;
export type CustomerSource = (typeof CUSTOMER_SOURCES)[number];

/** Calling code used for numbers typed without one (India-first). */
export const DEFAULT_CALLING_CODE = "91";

/**
 * A phone number as typed → E.164 (+<country><number>), or null if it can't
 * be one. Spaces, dashes, dots and brackets are ignored. Without a country
 * code, a 10-digit number (optionally with a leading 0, or 91) is Indian.
 */
export function normalisePhone(input: string): string | null {
  const raw = input.trim().replace(/[\s().-]/g, "");
  let e164: string;
  if (raw.startsWith("+")) e164 = raw;
  else if (raw.startsWith("00")) e164 = `+${raw.slice(2)}`;
  else if (/^[0-9]{10}$/.test(raw)) e164 = `+${DEFAULT_CALLING_CODE}${raw}`;
  else if (/^0[0-9]{10}$/.test(raw)) e164 = `+${DEFAULT_CALLING_CODE}${raw.slice(1)}`;
  else if (raw.startsWith(DEFAULT_CALLING_CODE) && raw.length === 12) e164 = `+${raw}`;
  else return null;
  return /^\+[1-9][0-9]{6,14}$/.test(e164) ? e164 : null;
}

/** +919876543210 → "+91 98765 43210"; other countries: "+<code> <rest>". */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const india = /^\+91([0-9]{5})([0-9]{5})$/.exec(e164);
  if (india) return `+91 ${india[1]} ${india[2]}`;
  return e164;
}

// Blank means "not set".
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date (YYYY-MM-DD) from 1900 up to today. */
const pastDate = (label: string) =>
  z
    .string()
    .trim()
    .regex(ISO_DATE, { error: `Enter the ${label} as a date.` })
    .refine(
      (v) => {
        const date = new Date(`${v}T00:00:00Z`);
        return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === v;
      },
      { error: `Enter a real ${label}.` },
    )
    .refine((v) => v >= "1900-01-01", { error: `Enter a ${label} after 1900.` })
    .refine((v) => v <= new Date().toISOString().slice(0, 10), {
      error: `The ${label} can't be in the future.`,
    });

const fields = {
  fullName: z
    .string({ error: "Enter the customer's name." })
    .trim()
    .min(1, { error: "Enter the customer's name." })
    .max(200, { error: "Use up to 200 characters." }),
  code: optional(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9/_-]{1,20}$/, { error: "Use up to 20 letters, digits, /, _ or -." }),
  ),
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
  gender: optional(z.enum(GENDERS, { error: "Choose female, male or other." })),
  dob: optional(pastDate("date of birth")),
  anniversary: optional(pastDate("anniversary")),
  address: addressSchema,
  notes: optional(z.string().trim().max(2000, { error: "Use up to 2000 characters." })),
  marketingConsent: z.boolean({ error: "Choose yes or no." }),
};

/** POST /api/v1/customers and the "Add customer" form. Only the name is required. */
export const createCustomerSchema = z
  .object({
    fullName: fields.fullName,
    code: fields.code.optional(),
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    gender: fields.gender.optional(),
    dob: fields.dob.optional(),
    anniversary: fields.anniversary.optional(),
    address: fields.address.optional(),
    notes: fields.notes.optional(),
    marketingConsent: fields.marketingConsent.default(false),
  })
  .strict();
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

/** PATCH /api/v1/customers/{id}: any field; null or blank clears an optional one. */
export const updateCustomerSchema = z
  .object({
    fullName: fields.fullName.optional(),
    code: fields.code.optional(),
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    gender: fields.gender.optional(),
    dob: fields.dob.optional(),
    anniversary: fields.anniversary.optional(),
    address: fields.address.optional(),
    notes: fields.notes.optional(),
    marketingConsent: fields.marketingConsent.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const CUSTOMER_PAGE_SIZE = 25;

/** GET /api/v1/customers?q=&page= */
export const listCustomersQuerySchema = z.object({
  q: z.string().trim().max(100, { error: "Search with up to 100 characters." }).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(CUSTOMER_PAGE_SIZE),
  /** Only customers with this tag (needs crm.note.view). */
  tagId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.uuid({ error: "Choose a tag." }).optional(),
  ),
  /** Only customers in this group (needs crm.note.view). */
  groupId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.uuid({ error: "Choose a group." }).optional(),
  ),
});
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
