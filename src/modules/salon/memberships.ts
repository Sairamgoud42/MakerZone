/**
 * Memberships (FR-SAL-03, Task 11.2): sessions or a balance paid for now and
 * used later, until an end date. Client-safe. Shared by /services/memberships,
 * its Server Actions, the billing screen and /api/v1/memberships. The database
 * (create_membership, update_membership) checks every rule again.
 */
import { z } from "zod";

export const MEMBERSHIP_KINDS = ["sessions", "value"] as const;
export type MembershipKind = (typeof MEMBERSHIP_KINDS)[number];

export interface MembershipService {
  serviceId: string;
  sessions: number;
}

/** What is sold. */
export interface Membership {
  id: string;
  name: string;
  description: string | null;
  kind: MembershipKind;
  price: number;
  /** value: what the customer can spend. */
  credit: number | null;
  validityDays: number;
  /** sessions only: a balance is sold without tax. */
  taxRateId: string | null;
  /** null: the business default. */
  priceIncludesTax: boolean | null;
  sacCode: string | null;
  isActive: boolean;
  services: MembershipService[];
}

export type CustomerMembershipStatus = "active" | "unpaid" | "used" | "expired" | "cancelled";
export const CUSTOMER_MEMBERSHIP_STATUS_LABELS: Record<CustomerMembershipStatus, string> = {
  active: "Active",
  unpaid: "Not paid yet",
  used: "Used up",
  expired: "Expired",
  cancelled: "Cancelled",
};

interface InvoiceRef {
  id: string;
  invoiceNumber: string;
}

/** A use of a customer's membership, or one given back. */
export interface MembershipUse {
  id: string;
  at: string;
  entry: "redeemed" | "restored";
  service: string | null;
  sessions: number | null;
  amount: number | null;
  /** null: the viewer can't see invoices. */
  invoice: InvoiceRef | null;
}

/** One a customer bought, as it was sold. */
export interface CustomerMembership {
  id: string;
  name: string;
  kind: MembershipKind;
  status: CustomerMembershipStatus;
  startsOn: string;
  /** The last day it can be used. */
  expiresOn: string;
  credit: number | null;
  balance: number | null;
  invoice: InvoiceRef | null;
  services: { serviceId: string; name: string; sessions: number; used: number }[];
  uses: MembershipUse[];
}

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
/** Up to 2 decimals. Accepts "5,000", "5000.50" or 5000. */
const money = (missing: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v),
    z.coerce
      .number({ error: missing })
      .min(0, { error: "Amounts can't be negative." })
      .max(10_000_000, { error: "Enter at most 1,00,00,000." })
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
        error: "Use at most 2 decimals.",
      }),
  );

const fields = {
  name: z
    .string({ error: "Give the membership a name." })
    .trim()
    .min(1, { error: "Give the membership a name." })
    .max(60, { error: "Use up to 60 characters." }),
  description: z.preprocess(
    blankToNull,
    z.string().trim().max(1000, { error: "Use up to 1000 characters." }).nullable(),
  ),
  price: money("Enter the membership's price."),
  credit: money("Enter what the customer can spend.").refine((n) => n > 0, {
    error: "Enter what the customer can spend.",
  }),
  validityDays: z.coerce
    .number({ error: "Enter how many days it is valid." })
    .int({ error: "Use whole days." })
    .min(1, { error: "Use 1 day or more." })
    .max(3650, { error: "Use at most 3650 days (10 years)." }),
  taxRateId: z.preprocess(blankToNull, z.uuid({ error: "Choose a tax rate." }).nullable()),
  priceIncludesTax: z.boolean({ error: "Choose yes or no." }).nullable(),
  sacCode: z.preprocess(
    blankToNull,
    z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, { error: "Use a 4–8 digit code." })
      .nullable(),
  ),
  isActive: z.boolean({ error: "Choose whether it's on sale." }),
  services: z
    .array(
      z
        .object({
          serviceId: z.uuid({ error: "Choose a service." }),
          sessions: z.coerce
            .number({ error: "Enter how many sessions." })
            .int({ error: "Use whole sessions." })
            .min(1, { error: "Give 1 session or more." })
            .max(100, { error: "Give at most 100 sessions." }),
        })
        .strict(),
      { error: "Choose the services." },
    )
    .min(1, { error: "Choose at least one service." })
    .max(20, { error: "Choose at most 20 services." })
    .refine((list) => new Set(list.map((s) => s.serviceId)).size === list.length, {
      error: "List each service once, with its sessions.",
    }),
};

const shared = {
  name: fields.name,
  description: fields.description.optional(),
  price: fields.price,
  validityDays: fields.validityDays,
  isActive: fields.isActive.default(true),
};

/** POST /api/v1/memberships: sessions of services, or a balance to spend. */
export const membershipSchema = z.discriminatedUnion(
  "kind",
  [
    z
      .object({
        kind: z.literal("sessions"),
        ...shared,
        taxRateId: fields.taxRateId.optional(),
        priceIncludesTax: fields.priceIncludesTax.optional(),
        sacCode: fields.sacCode.optional(),
        services: fields.services,
      })
      .strict(),
    z.object({ kind: z.literal("value"), ...shared, credit: fields.credit }).strict(),
  ],
  { error: "Choose sessions or a balance." },
);
export type MembershipInput = z.infer<typeof membershipSchema>;

/** PATCH /api/v1/memberships/{id}: any field but the kind; services replaces the list. */
export const updateMembershipSchema = z
  .object({
    name: fields.name.optional(),
    description: fields.description.optional(),
    price: fields.price.optional(),
    credit: fields.credit.optional(),
    validityDays: fields.validityDays.optional(),
    taxRateId: fields.taxRateId.optional(),
    priceIncludesTax: fields.priceIncludesTax.optional(),
    sacCode: fields.sacCode.optional(),
    isActive: fields.isActive.optional(),
    services: fields.services.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateMembershipInput = z.infer<typeof updateMembershipSchema>;

const flag = z
  .enum(["true", "false"], { error: "Use true or false." })
  .optional()
  .transform((v) => v === "true");

/** GET /api/v1/memberships: on sale only, unless includeInactive. */
export const listMembershipsQuerySchema = z.object({ includeInactive: flag });
export type ListMembershipsQuery = Partial<z.infer<typeof listMembershipsQuerySchema>>;

/** GET /api/v1/customers/{id}/memberships: all, or only those that can be used now. */
export const customerMembershipsQuerySchema = z.object({ usable: flag });

/** "10 × Facial, 2 × Haircut, valid 365 days" / "₹6,000 to spend, valid 365 days" */
export function describeMembership(
  m: Pick<Membership, "kind" | "credit" | "validityDays" | "services">,
  serviceName: (id: string) => string,
  formatMoney: (amount: number) => string,
): string {
  const what =
    m.kind === "value"
      ? `${formatMoney(m.credit ?? 0)} to spend`
      : m.services.map((s) => `${s.sessions} × ${serviceName(s.serviceId)}`).join(", ");
  return `${what}, valid ${m.validityDays} ${m.validityDays === 1 ? "day" : "days"}`;
}

/** "7 of 10 Facial left" per service, or "₹4,200 of ₹6,000 left". */
export function describeRemaining(
  m: Pick<CustomerMembership, "kind" | "credit" | "balance" | "services">,
  formatMoney: (amount: number) => string,
): string {
  if (m.kind === "value") {
    return `${formatMoney(m.balance ?? 0)} of ${formatMoney(m.credit ?? 0)} left`;
  }
  return m.services
    .map((s) => `${s.name}: ${s.sessions - s.used} of ${s.sessions} left`)
    .join(" · ");
}
