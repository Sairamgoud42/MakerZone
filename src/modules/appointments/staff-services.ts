/**
 * Staff ↔ services (FR-APT-01, FR-APT-02, Task 7.1): which staff perform
 * which services, each optionally with their own duration and price.
 * Client-safe. The database (set_staff_services / set_service_staff) checks
 * every rule again.
 */
import { z } from "zod";

import { priceAtBranch, type BranchException } from "@/modules/core";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** Blank: the service's own duration. */
const durationOverride = z.preprocess(
  blankToNull,
  z.coerce
    .number({ error: "Enter minutes." })
    .int({ error: "Use whole minutes." })
    .min(1, { error: "At least 1 minute." })
    .max(1440, { error: "At most 1440 minutes." })
    .nullable(),
);

/** Blank: the service's price at the branch. "1,299" is 1299. */
const priceOverride = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(/,/g, "") || null : v),
  z.coerce
    .number({ error: "Enter an amount." })
    .min(0, { error: "The amount can't be negative." })
    .max(10_000_000, { error: "Enter at most 1,00,00,000." })
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
      error: "Use at most 2 decimals.",
    })
    .nullable(),
);

const unique = <T>(key: (item: T) => string, message: string) =>
  [(list: T[]) => new Set(list.map(key)).size === list.length, { error: message }] as const;

/** PUT /api/v1/staff/{id}/services: the staff member's whole list. */
export const staffServicesSchema = z
  .object({
    services: z
      .array(
        z
          .object({
            serviceId: z.uuid({ error: "Choose a service." }),
            durationOverride: durationOverride.optional(),
            priceOverride: priceOverride.optional(),
          })
          .strict(),
      )
      .max(1000)
      .refine(...unique((s: { serviceId: string }) => s.serviceId, "List each service once.")),
  })
  .strict();
export type StaffServicesInput = z.infer<typeof staffServicesSchema>;

/** PUT /api/v1/services/{id}/staff: the service's whole list. */
export const serviceStaffSchema = z
  .object({
    staff: z
      .array(
        z
          .object({
            staffId: z.uuid({ error: "Choose a staff member." }),
            durationOverride: durationOverride.optional(),
            priceOverride: priceOverride.optional(),
          })
          .strict(),
      )
      .max(1000)
      .refine(...unique((s: { staffId: string }) => s.staffId, "List each staff member once.")),
  })
  .strict();
export type ServiceStaffInput = z.infer<typeof serviceStaffSchema>;

export interface StaffServiceLink {
  staffId: string;
  serviceId: string;
  /** null: the service's own duration. */
  durationOverride: number | null;
  /** null: the service's price at the branch. */
  priceOverride: number | null;
}

/**
 * How long a service takes and what it costs when this staff member does it
 * at this branch: their overrides, else the service's duration and branch
 * price. Null when the branch doesn't offer the service.
 */
export function serviceTerms(
  service: { durationMin: number; price: number; branches: readonly BranchException[] },
  link: Pick<StaffServiceLink, "durationOverride" | "priceOverride"> | null | undefined,
  branchId: string,
): { durationMin: number; price: number } | null {
  const branchPrice = priceAtBranch(service, branchId);
  if (branchPrice === null) return null;
  return {
    durationMin: link?.durationOverride ?? service.durationMin,
    price: link?.priceOverride ?? branchPrice,
  };
}
