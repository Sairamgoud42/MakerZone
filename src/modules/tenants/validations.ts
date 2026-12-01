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

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  salon: "Salon",
  spa: "Spa",
  clinic: "Clinic",
  consultant: "Consultant",
  fitness: "Fitness studio",
  retail: "Retail shop",
  other: "Something else",
};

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

// ── Invitations (FR-BA-06) ──────────────────────────────────────────────────

export const createInvitationSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ error: "Enter a valid email address." })),
    roleIds: z.array(z.uuid()).min(1, { error: "Choose at least one role." }),
    branchIds: z.array(z.uuid()).default([]),
    allBranches: z.boolean().default(false),
  })
  .refine((v) => v.allBranches || v.branchIds.length > 0, {
    path: ["branchIds"],
    error: "Choose all branches or at least one branch.",
  });

/** The secret from the invitation link (base64url, 32 bytes). */
export const invitationTokenSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, { error: "This invitation link is not valid." }),
});

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const INVITATION_STATUSES = ["pending", "accepted", "revoked", "expired"] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];
