/**
 * Service catalogue schemas and helpers (FR-CORE-03), shared by the services
 * pages, their Server Actions and /api/v1/services. Client-safe. The
 * database checks every rule again.
 */
import { z } from "zod";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());

/** Up to 2 decimals, 0 – 1 crore. Accepts "450", "450.5" or 450. Products use it too. */
export const money = z.preprocess(
  // Blank is missing (not 0); "1,299" is 1299.
  (v) => (typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v),
  z.coerce
    .number({ error: "Enter an amount." })
    .min(0, { error: "The amount can't be negative." })
    .max(10_000_000, { error: "Enter at most 1,00,00,000." })
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
      error: "Use at most 2 decimals.",
    }),
);

const minutes = (max: number, label: string) =>
  z.coerce
    .number({ error: `Enter the ${label} in minutes.` })
    .int({ error: "Use whole minutes." })
    .min(0, { error: "Use 0 or more minutes." })
    .max(max, { error: `Use at most ${max} minutes.` });

export const categoryNameSchema = z
  .object({
    name: z
      .string({ error: "Enter a name." })
      .trim()
      .min(1, { error: "Enter a name." })
      .max(60, { error: "Use up to 60 characters." }),
  })
  .strict();
export type CategoryNameInput = z.infer<typeof categoryNameSchema>;

/** One branch exception; offered at the base price (price null) means "no exception". */
export const serviceBranchSchema = z
  .object({
    branchId: z.uuid({ error: "Choose a branch." }),
    isOffered: z.boolean({ error: "Choose yes or no." }),
    price: z.preprocess(blankToNull, money.nullable()),
  })
  .strict();
export type ServiceBranchInput = z.infer<typeof serviceBranchSchema>;

export const serviceBranchesSchema = z
  .array(serviceBranchSchema)
  .max(500)
  .refine((list) => new Set(list.map((b) => b.branchId)).size === list.length, {
    error: "Each branch only once.",
  });

const fields = {
  name: z
    .string({ error: "Enter the service name." })
    .trim()
    .min(1, { error: "Enter the service name." })
    .max(120, { error: "Use up to 120 characters." }),
  categoryId: optional(z.uuid({ error: "Choose a category." })),
  description: optional(z.string().trim().max(1000, { error: "Use up to 1000 characters." })),
  durationMin: minutes(1440, "duration").min(1, { error: "A service takes at least 1 minute." }),
  bufferBeforeMin: minutes(240, "time before"),
  bufferAfterMin: minutes(240, "time after"),
  price: money,
  sacCode: optional(
    z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, { error: "Use the 4–8 digit SAC code, e.g. 999721." }),
  ),
  isOnlineBookable: z.boolean({ error: "Choose yes or no." }),
  branches: serviceBranchesSchema,
  taxRateId: optional(z.uuid({ error: "Choose a tax rate." })),
  /** null: the business default (prices include / exclude tax). */
  priceIncludesTax: z.boolean({ error: "Choose yes or no." }).nullable(),
};

/** POST /api/v1/services and the "Add service" form. */
export const createServiceSchema = z
  .object({
    name: fields.name,
    categoryId: fields.categoryId.optional(),
    description: fields.description.optional(),
    durationMin: fields.durationMin,
    bufferBeforeMin: fields.bufferBeforeMin.default(0),
    bufferAfterMin: fields.bufferAfterMin.default(0),
    price: fields.price,
    sacCode: fields.sacCode.optional(),
    isOnlineBookable: fields.isOnlineBookable.default(true),
    branches: fields.branches.optional(),
    taxRateId: fields.taxRateId.optional(),
    priceIncludesTax: fields.priceIncludesTax.optional(),
  })
  .strict();
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

/** PATCH /api/v1/services/{id}: any field. `branches` alone is allowed per branch scope. */
export const updateServiceSchema = z
  .object({
    name: fields.name.optional(),
    categoryId: fields.categoryId.optional(),
    description: fields.description.optional(),
    durationMin: fields.durationMin.optional(),
    bufferBeforeMin: fields.bufferBeforeMin.optional(),
    bufferAfterMin: fields.bufferAfterMin.optional(),
    price: fields.price.optional(),
    sacCode: fields.sacCode.optional(),
    isOnlineBookable: fields.isOnlineBookable.optional(),
    branches: fields.branches.optional(),
    taxRateId: fields.taxRateId.optional(),
    priceIncludesTax: fields.priceIncludesTax.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

/** GET /api/v1/services?branchId=&q= */
export const listServicesQuerySchema = z.object({
  branchId: z.uuid({ error: "Choose a branch." }).optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListServicesQuery = z.infer<typeof listServicesQuerySchema>;

/** 90 → "1 h 30 min", 45 → "45 min", 120 → "2 h". */
export function formatDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} min`;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

/** 450 → "₹450", 1299.5 → "₹1,299.50" (Indian grouping). */
export function formatMoney(amount: number, currency = "INR"): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export interface BranchException {
  branchId: string;
  isOffered: boolean;
  price: number | null;
}

/** Offered at the branch, and at what price (null when not offered there). */
export function priceAtBranch(
  service: { price: number; branches: readonly BranchException[] },
  branchId: string,
): number | null {
  const exception = service.branches.find((b) => b.branchId === branchId);
  if (!exception) return service.price;
  if (!exception.isOffered) return null;
  return exception.price ?? service.price;
}
