/** Super Admin schemas, shared by the admin pages and /api/v1/admin. Client-safe. */
import { z } from "zod";

export const TENANT_STATUSES = ["active", "suspended", "closed"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const listTenantsQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
  status: z.enum(TENANT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});
export type ListTenantsQuery = z.infer<typeof listTenantsQuerySchema>;

/** Body of POST /api/v1/admin/tenants/{id}/(suspend|activate|close). */
export const tenantStatusChangeSchema = z.object({
  reason: z
    .string({ error: "Give a reason." })
    .trim()
    .min(3, { error: "Give a reason (at least 3 characters)." })
    .max(500),
});
export type TenantStatusChange = z.infer<typeof tenantStatusChangeSchema>;

/** The status each admin action sets. */
export const STATUS_ACTIONS = {
  suspend: "suspended",
  activate: "active",
  close: "closed",
} as const satisfies Record<string, TenantStatus>;
export type StatusAction = keyof typeof STATUS_ACTIONS;

// ── Modules (FR-SA-03) ──────────────────────────────────────────────────────
export const MODULE_KEY = /^[a-z][a-z0-9_]*$/;

/** PATCH /api/v1/admin/modules/{key}: the parts Super Admins own (the rest comes from code). */
export const updateModuleSchema = z
  .object({
    description: z.string().trim().max(500).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => v.description !== undefined || v.isActive !== undefined, {
    error: "Send a description or isActive.",
  });
export type UpdateModuleInput = z.infer<typeof updateModuleSchema>;

export const DEPENDENCY_TYPES = ["hard", "soft"] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

/** PUT /api/v1/admin/modules/{key}/dependencies/{requires}. */
export const moduleDependencySchema = z.object({
  type: z.enum(DEPENDENCY_TYPES, { error: "Choose hard or soft." }),
});
