/**
 * Branch schemas (FR-BA-04), shared by forms, Server Actions and the REST API.
 * Client-safe. The table checks in the database enforce the same rules again.
 */
import { z } from "zod";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const time = z
  .string()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, { error: "Use 24-hour time, e.g. 09:30." });

const interval = z
  .object({ open: time, close: time })
  .refine((v) => v.open < v.close, { path: ["close"], error: "Closing must be after opening." });

/** Opening hours per weekday. A missing or empty day is closed. */
export const workingHoursSchema = z
  .partialRecord(z.enum(WEEKDAYS), z.array(interval).max(4, { error: "At most 4 shifts a day." }))
  .superRefine((hours, ctx) => {
    for (const [day, intervals] of Object.entries(hours)) {
      const sorted = [...(intervals ?? [])].sort((a, b) => a.open.localeCompare(b.open));
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].open < sorted[i - 1].close) {
          ctx.addIssue({ code: "custom", path: [day], message: "Shifts must not overlap." });
          break;
        }
      }
    }
  });
export type WorkingHours = z.infer<typeof workingHoursSchema>;

// Optional text: blank means "not set".
const optionalText = (schema: z.ZodType<string, string>) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullish());

const branchFields = {
  name: z
    .string({ error: "Enter the branch name." })
    .trim()
    .min(1, { error: "Enter the branch name." })
    .max(100),
  code: z
    .string({ error: "Enter a short code." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,9}$/, {
      error: "Use up to 10 letters, digits or hyphens, e.g. MAIN or BLR-1.",
    }),
  address: z.record(z.string(), z.string().max(200)).optional(),
  gstin: optionalText(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, {
        error: "Enter a valid 15-character GSTIN.",
      }),
  ),
  stateCode: optionalText(
    z
      .string()
      .trim()
      .regex(/^[0-9]{2}$/, { error: "Use the 2-digit GST state code." }),
  ),
  timezone: optionalText(z.string().trim().max(64)),
  phone: optionalText(
    z
      .string()
      .trim()
      .regex(/^\+?[0-9]{7,15}$/, { error: "Enter a valid phone number." }),
  ),
  email: optionalText(
    z
      .string()
      .trim()
      .pipe(z.email({ error: "Enter a valid email address." })),
  ),
  workingHours: workingHoursSchema.optional(),
};

/** The GST state code is the first two digits of the GSTIN; fill it in when missing. */
function withStateCode<T extends { gstin?: string | null; stateCode?: string | null }>(v: T): T {
  return v.gstin && v.stateCode === undefined ? { ...v, stateCode: v.gstin.slice(0, 2) } : v;
}

const gstinMatchesState = {
  check: (v: { gstin?: string | null; stateCode?: string | null }) =>
    !v.gstin || !v.stateCode || v.gstin.startsWith(v.stateCode),
  options: { path: ["stateCode"], error: "The state code must match the GSTIN's first 2 digits." },
};

export const createBranchSchema = z
  .object(branchFields)
  .transform(withStateCode)
  .refine(gstinMatchesState.check, gstinMatchesState.options);
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

/**
 * PATCH body: any field (null clears an optional one), plus isActive and
 * isDefault (true makes this the default branch; the old default stays active).
 */
export const updateBranchSchema = z
  .object({
    ...Object.fromEntries(
      Object.entries(branchFields).map(([key, schema]) => [key, schema.optional()]),
    ),
    isActive: z.boolean().optional(),
    isDefault: z.literal(true, { error: "Make another branch the default instead." }).optional(),
  } as {
    [K in keyof typeof branchFields]: z.ZodOptional<(typeof branchFields)[K]>;
  } & {
    isActive: z.ZodOptional<z.ZodBoolean>;
    isDefault: z.ZodOptional<z.ZodLiteral<true>>;
  })
  .transform(withStateCode)
  .refine(gstinMatchesState.check, gstinMatchesState.options)
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

export const listBranchesQuerySchema = z.object({
  includeInactive: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
