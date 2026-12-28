/**
 * Payment schemas (FR-CORE-07), shared by the payment dialogs, the payments
 * page and /api/v1/payments. Client-safe. Balances are kept by the database
 * (record_payments / reverse_payment); these only validate what is sent.
 */
import { z } from "zod";

export const PAYMENT_METHODS = [
  "cash",
  "upi",
  "card",
  "bank_transfer",
  "cheque",
  "online",
  "other",
] as const;
/** Every method a payment can have: also from the balance of a customer's membership (Task 11.2). */
export const RECORDED_PAYMENT_METHODS = [...PAYMENT_METHODS, "membership"] as const;
export type PaymentMethod = (typeof RECORDED_PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  online: "Online",
  other: "Other",
  membership: "Membership",
};

const blankText = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const blankNumber = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v;

const MEMBERSHIP_OPTION = "membership:";

/** A customer's membership with a balance to pay from. */
export interface MembershipBalance {
  id: string;
  name: string;
  balance: number;
}

/** A payment's value in a method list: "cash", or "membership:<id>" for one of the customer's. */
export const paymentOption = (p: { method: PaymentMethod; customerMembershipId?: string }) =>
  p.customerMembershipId ? `${MEMBERSHIP_OPTION}${p.customerMembershipId}` : p.method;

export function parsePaymentOption(value: string): {
  method: PaymentMethod;
  customerMembershipId?: string;
} {
  return value.startsWith(MEMBERSHIP_OPTION)
    ? { method: "membership", customerMembershipId: value.slice(MEMBERSHIP_OPTION.length) }
    : { method: value as PaymentMethod };
}

/** A membership payment says which of the customer's memberships pays; no other does. */
export const namesItsMembership = (p: {
  method: PaymentMethod;
  customerMembershipId?: string | undefined;
}) => (p.method === "membership") === (p.customerMembershipId !== undefined);

export const paymentEntrySchema = z
  .object({
    method: z.enum(RECORDED_PAYMENT_METHODS, { error: "Choose how it was paid." }),
    customerMembershipId: z.uuid({ error: "Choose the membership." }).optional(),
    amount: z.preprocess(
      blankNumber,
      z.coerce
        .number({ error: "Enter the amount." })
        .gt(0, { error: "Enter an amount above 0." })
        .max(10_000_000, { error: "Enter at most 1,00,00,000." })
        .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
          error: "Use at most 2 decimals.",
        }),
    ),
    reference: z.preprocess(blankText, z.string().trim().max(100).optional()),
    notes: z.preprocess(blankText, z.string().trim().max(500).optional()),
  })
  .strict()
  .refine(namesItsMembership, {
    error: "Choose the membership it is paid from.",
    path: ["customerMembershipId"],
  });
export type PaymentEntryInput = z.infer<typeof paymentEntrySchema>;

/** POST /api/v1/invoices/{id}/payments: one payment, or a split (up to 10). */
export const recordPaymentsSchema = z
  .object({
    payments: z
      .array(paymentEntrySchema)
      .min(1, { error: "Add a payment." })
      .max(10, { error: "Split a payment into at most 10 parts." }),
    idempotencyKey: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export type RecordPaymentsInput = z.infer<typeof recordPaymentsSchema>;

export const reversePaymentSchema = z
  .object({
    reason: z
      .string({ error: "Give a reason for reversing." })
      .trim()
      .min(1, { error: "Give a reason for reversing." })
      .max(500, { error: "Use up to 500 characters." }),
  })
  .strict();
export type ReversePaymentInput = z.infer<typeof reversePaymentSchema>;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use YYYY-MM-DD." });

export const PAYMENT_PAGE_SIZE = 50;

/** GET /api/v1/payments?invoiceId=&branchId=&method=&from=&to=&page= */
export const listPaymentsQuerySchema = z.object({
  invoiceId: z.uuid().optional(),
  branchId: z.uuid().optional(),
  method: z.enum(RECORDED_PAYMENT_METHODS).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(PAYMENT_PAGE_SIZE),
});
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;

/** GET /api/v1/payments/summary?from=&to=&branchId= (up to a year). */
export const paymentSummaryQuerySchema = z
  .object({ from: isoDate, to: isoDate, branchId: z.uuid().optional() })
  .refine((v) => v.from <= v.to, { error: "The start must be before the end.", path: ["to"] });
export type PaymentSummaryQuery = z.infer<typeof paymentSummaryQuerySchema>;
