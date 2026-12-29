/**
 * Staff commissions (FR-SAL-04, Task 11.3): the rules, and what each person
 * earned. Client-safe. Shared by /commissions, its Server Actions,
 * /api/v1/commission-rules and /api/v1/commissions. The database
 * (create_commission_rule, update_commission_rule, report_commissions) checks
 * every rule again and works out what is earned when a bill is paid.
 */
import { z } from "zod";

import { dashboardQuerySchema } from "@/modules/reporting";

export const COMMISSION_TARGETS = [
  "services",
  "category",
  "service",
  "memberships",
  "other",
] as const;
export type CommissionTarget = (typeof COMMISSION_TARGETS)[number];

export const COMMISSION_TARGET_LABELS: Record<CommissionTarget, string> = {
  services: "All services",
  category: "A category of services",
  service: "One service",
  memberships: "Selling memberships",
  other: "Items typed in on a bill",
};

export const COMMISSION_RATE_TYPES = ["percent", "amount"] as const;
export type CommissionRateType = (typeof COMMISSION_RATE_TYPES)[number];

export const COMMISSION_MAX_AMOUNT = 100_000;

export interface CommissionRate {
  rateType: CommissionRateType;
  /** A percentage of the line before GST, or an amount for each one. */
  rate: number;
}

export interface CommissionRule extends CommissionRate {
  id: string;
  /** null: everyone. */
  staffId: string | null;
  appliesTo: CommissionTarget;
  categoryId: string | null;
  serviceId: string | null;
}

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const fields = {
  rateType: z.enum(COMMISSION_RATE_TYPES, { error: "Choose a percentage or an amount." }),
  /** Up to 2 decimals. Accepts "1,000", "12.5" or 12.5. */
  rate: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v),
    z.coerce
      .number({ error: "Enter the commission." })
      .min(0, { error: "Enter 0 or more." })
      .max(COMMISSION_MAX_AMOUNT, { error: "Enter at most 1,00,000." })
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
        error: "Use at most 2 decimals.",
      }),
  ),
};

const percentFits = (v: { rateType?: CommissionRateType; rate?: number }) =>
  v.rateType !== "percent" || v.rate === undefined || v.rate <= 100;
const PERCENT = { path: ["rate"], error: "Use at most 100%." };

/** POST /api/v1/commission-rules. */
export const commissionRuleSchema = z
  .object({
    staffId: z.preprocess(blankToNull, z.uuid({ error: "Choose a staff member." }).nullish()),
    appliesTo: z.enum(COMMISSION_TARGETS, { error: "Choose what it is for." }),
    categoryId: z.preprocess(blankToNull, z.uuid({ error: "Choose a category." }).nullish()),
    serviceId: z.preprocess(blankToNull, z.uuid({ error: "Choose a service." }).nullish()),
    ...fields,
  })
  .strict()
  .refine(percentFits, PERCENT)
  .refine((v) => v.appliesTo !== "category" || v.categoryId, {
    path: ["categoryId"],
    error: "Choose a category.",
  })
  .refine((v) => v.appliesTo !== "service" || v.serviceId, {
    path: ["serviceId"],
    error: "Choose a service.",
  });
export type CommissionRuleInput = z.infer<typeof commissionRuleSchema>;

/** PATCH /api/v1/commission-rules/{id}: only the rate changes. */
export const updateCommissionRuleSchema = z
  .object({ rateType: fields.rateType.optional(), rate: fields.rate.optional() })
  .strict()
  .refine(percentFits, PERCENT)
  .refine((v) => v.rateType !== undefined || v.rate !== undefined, {
    error: "Send at least one change.",
  });
export type UpdateCommissionRuleInput = z.infer<typeof updateCommissionRuleSchema>;

/** Lines on screen, and in a download (the database's most). */
export const COMMISSION_LINES_SHOWN = 200;
export const COMMISSION_LINES_EXPORTED = 10_000;

/** GET /api/v1/commissions?from=&to=&branchId=&staffId= */
export const commissionQuerySchema = dashboardQuerySchema.safeExtend({
  staffId: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.uuid({ error: "Use a staff id." }).optional(),
  ),
});
export type CommissionQuery = z.infer<typeof commissionQuerySchema>;

export interface CommissionTotals {
  /** Lines earned on, less those taken back. */
  items: number;
  /** What the rates applied to, net of what was taken back. */
  base: number;
  earned: number;
  /** Taken back in the period (a payment reversed, a bill cancelled). */
  reversed: number;
  /** earned less reversed: what to pay. */
  amount: number;
}

export interface CommissionReportRow extends CommissionTotals {
  staffId: string;
  name: string;
  isActive: boolean;
}

export interface CommissionLine extends CommissionRate {
  id: string;
  /** The day it was earned or taken back (YYYY-MM-DD). */
  date: string;
  entry: "earned" | "reversed";
  staffId: string;
  name: string;
  invoiceId: string;
  invoiceNumber: string;
  description: string;
  qty: number;
  /** Below 0 when taken back, like amount. */
  base: number;
  amount: number;
}

export interface CommissionReport {
  from: string;
  to: string;
  /** Most first. */
  rows: CommissionReportRow[];
  totals: CommissionTotals;
  /** Newest first. */
  lines: CommissionLine[];
}

/** "10%", "₹100 each". */
export const describeCommissionRate = (
  { rateType, rate }: CommissionRate,
  money: (n: number) => string,
): string => (rateType === "percent" ? `${rate}%` : `${money(rate)} each`);

/** What a rule is for: "Hair colour", "Hair (category)", "All services". */
export function describeCommissionTarget(
  rule: Pick<CommissionRule, "appliesTo" | "categoryId" | "serviceId">,
  names: {
    services: ReadonlyMap<string, string>;
    categories: ReadonlyMap<string, string>;
  },
): string {
  if (rule.appliesTo === "service") {
    return names.services.get(rule.serviceId ?? "") ?? "A removed service";
  }
  if (rule.appliesTo === "category") {
    const name = names.categories.get(rule.categoryId ?? "");
    return name ? `${name} (category)` : "A removed category";
  }
  return COMMISSION_TARGET_LABELS[rule.appliesTo];
}

const SPECIFIC: Record<CommissionTarget, number> = {
  service: 0,
  category: 1,
  services: 2,
  memberships: 3,
  other: 4,
};

/** In the order they are looked at: the most specific first. */
export const byCommissionTarget = (
  a: Pick<CommissionRule, "appliesTo">,
  b: Pick<CommissionRule, "appliesTo">,
): number => SPECIFIC[a.appliesTo] - SPECIFIC[b.appliesTo];
