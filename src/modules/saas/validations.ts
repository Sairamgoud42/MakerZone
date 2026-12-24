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

/** GET /api/v1/admin/payments (Task 9.9): from and to are India dates, both included. */
export const listPaymentsQuerySchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((v) => v || undefined),
    from: z.iso.date({ error: "Give the start date as YYYY-MM-DD." }).optional(),
    to: z.iso.date({ error: "Give the end date as YYYY-MM-DD." }).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(200).optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    error: "The start date is after the end date.",
    path: ["to"],
  });
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;

/** GET /api/v1/admin/revenue (Task 9.9): how many months of history, this one included. */
export const revenueQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(36).default(12),
});
export type RevenueQuery = z.infer<typeof revenueQuerySchema>;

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

// ── Plans (FR-SA-05) and module prices (FR-SA-04) ───────────────────────────
export const PLAN_KEY = /^[a-z][a-z0-9_]*$/;
export const BILLING_CYCLES = ["monthly", "yearly"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

const days = (max: number) => z.coerce.number().int().min(0).max(max);

/** PUT /api/v1/admin/plans/{key}: create (name required) or edit. */
export const savePlanSchema = z.object({
  name: z.string().trim().min(1, { error: "Enter a name." }).max(100).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isPublic: z.boolean().optional(),
  isCustom: z.boolean().optional(),
  isActive: z.boolean().optional(),
  trialDays: days(365).optional(),
  graceDays: days(90).optional(),
  readOnlyDays: days(365).optional(),
  sort: z.coerce.number().int().min(0).max(10_000).optional(),
});
export type SavePlanInput = z.infer<typeof savePlanSchema>;

/** A price in rupees (GST-exclusive); null stops offering that billing cycle. */
export const priceSchema = z.object({
  amount: z.coerce.number().min(0).max(10_000_000).multipleOf(0.01).nullable(),
});

export const planModulesSchema = z.object({
  modules: z.array(z.string().regex(MODULE_KEY)).max(50),
});

export const FEATURE_KEY = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
/** PUT /api/v1/admin/plans/{key}/features/{feature}. */
export const planFeatureSchema = z.object({
  enabled: z.boolean(),
  value: z.json().optional(),
});

/** PUT /api/v1/admin/plans/{key}/limits/{metric}: null = no limit of that kind. */
export const planLimitSchema = z
  .object({
    soft: z.coerce.number().int().min(0).nullable(),
    hard: z.coerce.number().int().min(0).nullable(),
  })
  .refine((v) => v.soft === null || v.hard === null || v.soft <= v.hard, {
    path: ["soft"],
    error: "The warning level cannot be above the hard limit.",
  });
export type PlanLimitInput = z.infer<typeof planLimitSchema>;

// ── Manual subscriptions (FR-SA-06, FR-SA-07) ───────────────────────────────
const reason = z
  .string({ error: "Give a reason." })
  .trim()
  .min(3, { error: "Give a reason (at least 3 characters)." })
  .max(500);

export const assignPlanSchema = z.object({
  planKey: z.string().regex(PLAN_KEY, { error: "Choose a plan." }),
  billingCycle: z.enum(BILLING_CYCLES),
  reason,
});
export type AssignPlanInput = z.infer<typeof assignPlanSchema>;

/** Trial extension (1–90 days) and comp (1–366 days). */
export const extendTrialSchema = z.object({
  days: z.coerce.number().int().min(1).max(90, { error: "At most 90 days at a time." }),
  reason,
});
export const compSchema = z.object({
  days: z.coerce.number().int().min(1).max(366, { error: "At most 366 days at a time." }),
  reason,
});
/** A body with just a reason (removing an add-on or an override, …). */
export const reasonSchema = z.object({ reason });

// ── Limit overrides (Task 4.7) ──────────────────────────────────────────────
/** PUT /api/v1/admin/tenants/{id}/limit-overrides/{metric}: replaces the plan's limit. */
export const limitOverrideSchema = z
  .object({
    soft: z.coerce.number().int().min(0).nullable(),
    hard: z.coerce.number().int().min(0).nullable(),
    reason,
    /** ISO date-time; omitted or null = no expiry. */
    expiresAt: z.iso.datetime({ offset: true }).nullish(),
  })
  .refine((v) => v.soft === null || v.hard === null || v.soft <= v.hard, {
    path: ["soft"],
    error: "The warning level cannot be above the hard limit.",
  });
export type LimitOverrideInput = z.infer<typeof limitOverrideSchema>;

// ── Messaging credits (Task 10.5) ───────────────────────────────────────────
/** POST /api/v1/admin/tenants/{id}/messaging-credits: add credits, or take some away. */
export const messagingCreditsGrantSchema = z.object({
  channel: z.enum(["sms", "whatsapp"], { error: "Choose SMS or WhatsApp." }),
  amount: z.coerce
    .number({ error: "Enter a number of credits." })
    .int({ error: "Enter a whole number of credits." })
    .min(-1_000_000, { error: "At most 1,000,000 at a time." })
    .max(1_000_000, { error: "At most 1,000,000 at a time." })
    .refine((n) => n !== 0, { error: "Enter a number other than 0." }),
  reason,
});
export type MessagingCreditsGrantInput = z.infer<typeof messagingCreditsGrantSchema>;

// ── Feature flags (FR-SA-12) ────────────────────────────────────────────────
export const FLAG_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
export const FLAG_TYPES = ["release", "beta", "ops", "kill_switch"] as const;
export type FlagType = (typeof FLAG_TYPES)[number];

/** PUT /api/v1/admin/flags/{key}: create (description required) or edit. */
export const saveFlagSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, { error: "Describe what the flag controls." })
    .max(500)
    .optional(),
  type: z.enum(FLAG_TYPES).optional(),
  defaultEnabled: z.boolean().optional(),
  moduleKey: z.string().regex(MODULE_KEY).nullable().optional(),
});
export type SaveFlagInput = z.infer<typeof saveFlagSchema>;

export const FLAG_SCOPES = ["global", "plan", "tenant"] as const;
export type FlagScope = (typeof FLAG_SCOPES)[number];

/**
 * PUT /api/v1/admin/flags/{key}/rules: one rule. target = plan key (plan) or
 * business address (tenant); enabled null removes the rule.
 */
export const flagRuleSchema = z
  .object({
    scope: z.enum(FLAG_SCOPES),
    target: z.string().trim().max(100).nullish(),
    enabled: z.boolean().nullable(),
    rolloutPercent: z.coerce.number().int().min(0).max(100).nullish(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.scope === "global" || !!v.target, {
    path: ["target"],
    error: "Choose the plan or business.",
  })
  .refine((v) => v.scope === "global" || v.rolloutPercent == null, {
    path: ["rolloutPercent"],
    error: "A percentage rollout is only for the global rule.",
  });
export type FlagRuleInput = z.infer<typeof flagRuleSchema>;

// ── Platform users (FR-SA-10) ───────────────────────────────────────────────
export const PLATFORM_ROLE_KEYS = ["super_admin", "support_admin"] as const;

export const addPlatformUserSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Enter the email they signed up with." })),
  role: z.enum(PLATFORM_ROLE_KEYS),
  reason,
});
export type AddPlatformUserInput = z.infer<typeof addPlatformUserSchema>;

/** PATCH /api/v1/admin/platform-users/{userId}: role and/or active. */
export const updatePlatformUserSchema = z
  .object({
    role: z.enum(PLATFORM_ROLE_KEYS).optional(),
    isActive: z.boolean().optional(),
    reason,
  })
  .refine((v) => v.role !== undefined || v.isActive !== undefined, {
    error: "Change the role or whether they are active.",
  });
export type UpdatePlatformUserInput = z.infer<typeof updatePlatformUserSchema>;

// ── Audit viewer (FR-SA-13) ─────────────────────────────────────────────────
const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const day = z.preprocess(
  blankToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date like 2026-12-01." })
    .optional(),
);

/** GET /api/v1/admin/audit-logs and the /audit page (filters in the URL). */
export const listAuditQuerySchema = z.object({
  business: z.preprocess(blankToUndefined, z.string().trim().max(63).optional()),
  actor: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  action: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  /** Inclusive day (India time). */
  from: day,
  /** Inclusive day (India time). */
  to: day,
  scope: z.preprocess(blankToUndefined, z.enum(["platform", "business"]).optional()),
  views: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});
export type ListAuditQuery = z.infer<typeof listAuditQuerySchema>;
