/**
 * Business profile (FR-BA-02) and business settings (FR-BA-11) schemas,
 * shared by the settings page, its Server Actions and PATCH /api/v1/business.
 * Client-safe. Every field is optional (PATCH); the database checks again.
 */
import { z } from "zod";

import { initialSettingsSchema } from "./onboarding";
import { BUSINESS_TYPES } from "./validations";

// Blank means "not set".
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());

export const ADDRESS_FIELDS = ["line1", "line2", "city", "state", "pincode", "country"] as const;
export type AddressField = (typeof ADDRESS_FIELDS)[number];

/** Blank lines are dropped, so the stored address only holds what was filled in. */
export const addressSchema = z
  .object(
    Object.fromEntries(
      ADDRESS_FIELDS.map((field) => [
        field,
        z.string().trim().max(200, { error: "Use up to 200 characters." }).optional(),
      ]),
    ) as Record<AddressField, z.ZodOptional<z.ZodString>>,
  )
  .strict()
  .transform((address) =>
    Object.fromEntries(Object.entries(address).filter(([, value]) => value)),
  ) as unknown as z.ZodType<Partial<Record<AddressField, string>>>;

const profileFields = {
  legalName: z
    .string({ error: "Enter the legal name." })
    .trim()
    .min(1, { error: "Enter the legal name." })
    .max(200, { error: "Use up to 200 characters." }),
  displayName: z
    .string({ error: "Enter the business name." })
    .trim()
    .min(1, { error: "Enter the business name." })
    .max(100, { error: "Use up to 100 characters." }),
  businessType: z.enum(BUSINESS_TYPES, { error: "Choose a business type." }),
  pan: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { error: "Enter a valid 10-character PAN." }),
  ),
  email: optional(
    z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ error: "Enter a valid email address." })),
  ),
  phone: optional(
    z
      .string()
      .transform((v) => v.replace(/[\s()-]/g, ""))
      .pipe(z.string().regex(/^\+?[0-9]{7,15}$/, { error: "Enter a valid phone number." })),
  ),
  address: addressSchema.optional(),
};

const atLeastOne = {
  check: (v: object) => Object.values(v).some((value) => value !== undefined),
  options: { error: "Send at least one change." },
};

/** PATCH /api/v1/business: any profile field. The booking-page address (slug) is fixed. */
export const businessProfileSchema = z
  .object({
    legalName: profileFields.legalName.optional(),
    displayName: profileFields.displayName.optional(),
    businessType: profileFields.businessType.optional(),
    pan: profileFields.pan.optional(),
    email: profileFields.email.optional(),
    phone: profileFields.phone.optional(),
    address: profileFields.address,
  })
  .strict()
  .refine(atLeastOne.check, atLeastOne.options);
export type BusinessProfileInput = z.infer<typeof businessProfileSchema>;

export const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MM-YYYY"] as const;
/** Offered in the UI; the database accepts any `ll` or `ll-CC` code. */
export const LOCALES = [
  { code: "en-IN", label: "English (India)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "en-US", label: "English (US)" },
  { code: "hi-IN", label: "Hindi" },
] as const;

const fromInitial = initialSettingsSchema.shape;

/** PATCH /api/v1/business/settings: any setting. */
export const businessSettingsSchema = z
  .object({
    timezone: fromInitial.timezone.optional(),
    currency: fromInitial.currency.optional(),
    locale: z
      .string()
      .trim()
      .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, { error: "Choose a language." })
      .optional(),
    dateFormat: z.enum(DATE_FORMATS, { error: "Choose a date format." }).optional(),
    firstDayOfWeek: z.coerce
      .number()
      .int()
      .min(0, { error: "Choose a day." })
      .max(6, { error: "Choose a day." })
      .optional(),
    fyStartMonth: z.coerce
      .number()
      .int()
      .min(1, { error: "Choose a month." })
      .max(12, { error: "Choose a month." })
      .optional(),
    taxMode: fromInitial.taxMode.optional(),
    invoicePrefix: fromInitial.invoicePrefix.optional(),
    invoiceResetYearly: z.boolean().optional(),
    slotIntervalMinutes: fromInitial.slotIntervalMinutes.optional(),
    minNoticeMinutes: fromInitial.minNoticeMinutes.optional(),
    maxAdvanceDays: fromInitial.maxAdvanceDays.optional(),
    cancellationNoticeHours: fromInitial.cancellationNoticeHours.optional(),
  })
  .strict()
  .refine(atLeastOne.check, atLeastOne.options);
export type BusinessSettingsInput = z.infer<typeof businessSettingsSchema>;
