/**
 * Staff profile schemas (FR-CORE-02), shared by the staff pages, their
 * Server Actions and /api/v1/staff. Client-safe. The database checks every
 * rule again, including branch scope.
 */
import { z } from "zod";

import { normalisePhone } from "@/modules/customers";

/** Calendar colours offered in the form (any #rrggbb is accepted). */
export const STAFF_COLOURS = [
  "#7c3aed",
  "#2563eb",
  "#0891b2",
  "#059669",
  "#ca8a04",
  "#ea580c",
  "#e11d48",
  "#db2777",
] as const;

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());

const fields = {
  displayName: z
    .string({ error: "Enter the name shown to customers and on the calendar." })
    .trim()
    .min(1, { error: "Enter the name shown to customers and on the calendar." })
    .max(100, { error: "Use up to 100 characters." }),
  branchIds: z
    .array(z.uuid({ error: "Choose a branch." }), { error: "Choose at least one branch." })
    .min(1, { error: "Choose at least one branch." })
    .max(100)
    .transform((ids) => [...new Set(ids)]),
  phone: optional(
    z.string().transform((value, ctx) => {
      const phone = normalisePhone(value);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: "Enter a valid phone number." });
        return z.NEVER;
      }
      return phone;
    }),
  ),
  email: optional(
    z
      .string()
      .trim()
      .toLowerCase()
      .max(254, { error: "Use up to 254 characters." })
      .pipe(z.email({ error: "Enter a valid email address." })),
  ),
  designation: optional(z.string().trim().max(60, { error: "Use up to 60 characters." })),
  colour: optional(
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^#[0-9a-f]{6}$/, { error: "Use a colour like #7c3aed." }),
  ),
  isBookable: z.boolean({ error: "Choose yes or no." }),
  tenantUserId: optional(z.uuid({ error: "Choose a team member." })),
};

/** POST /api/v1/staff and the "Add staff" form. */
export const createStaffSchema = z
  .object({
    displayName: fields.displayName,
    branchIds: fields.branchIds,
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    designation: fields.designation.optional(),
    colour: fields.colour.optional(),
    isBookable: fields.isBookable.default(true),
    tenantUserId: fields.tenantUserId.optional(),
  })
  .strict();
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

/** PATCH /api/v1/staff/{id}: any field; isActive deactivates / reactivates. */
export const updateStaffSchema = z
  .object({
    displayName: fields.displayName.optional(),
    branchIds: fields.branchIds.optional(),
    phone: fields.phone.optional(),
    email: fields.email.optional(),
    designation: fields.designation.optional(),
    colour: fields.colour.optional(),
    isBookable: fields.isBookable.optional(),
    tenantUserId: fields.tenantUserId.optional(),
    isActive: z.boolean({ error: "Choose yes or no." }).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

/** GET /api/v1/staff?branchId=&includeInactive= */
export const listStaffQuerySchema = z.object({
  branchId: z.uuid({ error: "Choose a branch." }).optional(),
  includeInactive: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export type ListStaffQuery = z.infer<typeof listStaffQuerySchema>;

/** Initials for the calendar chip: "Asha Rao" → "AR", "Dr. Meera" → "DM". */
export function staffInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const letters =
    words.length > 1 ? [words[0][0], words.at(-1)![0]] : [...(words[0] ?? "?")].slice(0, 2);
  return letters.join("").toUpperCase();
}
