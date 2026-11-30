/**
 * Tenant schemas, shared by forms, Server Actions and the REST API. Client-safe.
 * The database checks the same rules (and the reserved-word list) again.
 */
import { z } from "zod";

/** Must match the tenants_business_type_check constraint. */
export const BUSINESS_TYPES = [
  "salon",
  "spa",
  "clinic",
  "consultant",
  "fitness",
  "retail",
  "other",
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** <slug>.<platform-domain>: lowercase letters, digits, single hyphens, 3–63 chars. */
export const slugSchema = z
  .string({ error: "Choose an address." })
  .trim()
  .toLowerCase()
  .pipe(
    z
      .string()
      .regex(/^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$/, {
        error: "Use 3–63 lowercase letters, digits or hyphens, not at the start or end.",
      })
      .refine((v) => !v.includes("--"), { error: "Do not use two hyphens in a row." }),
  );

export const provisionTenantSchema = z.object({
  slug: slugSchema,
  legalName: z.string().trim().min(1, { error: "Enter the legal name." }).max(200),
  displayName: z.string().trim().min(1, { error: "Enter the business name." }).max(100),
  businessType: z.enum(BUSINESS_TYPES, { error: "Choose a business type." }),
  planKey: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .optional(),
  branchName: z.string().trim().min(1).max(100).optional(),
  timezone: z.string().trim().min(1).optional(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, { error: "Use a 3-letter currency code." })
    .transform((v) => v.toUpperCase())
    .optional(),
});

export type ProvisionTenantInput = z.infer<typeof provisionTenantSchema>;

export const SLUG_STATUSES = ["available", "taken", "reserved", "format", "required"] as const;
export type SlugStatus = (typeof SLUG_STATUSES)[number];
