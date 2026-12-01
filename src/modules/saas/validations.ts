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
