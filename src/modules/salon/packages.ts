/**
 * Packages (FR-SAL-02, Task 11.1): services sold together at one price.
 * Client-safe. Shared by /services/packages, its Server Actions and
 * /api/v1/packages. The database (create_package, update_package) checks
 * every rule again. How a package is billed: packageUnits in @/modules/core.
 */
import { z } from "zod";

/** Services in a package, counting one that is in it twice as two. */
export const PACKAGE_MIN_SERVICES = 2;
export const PACKAGE_MAX_SERVICES = 20;

const SIZE = `A package has ${PACKAGE_MIN_SERVICES} to ${PACKAGE_MAX_SERVICES} services in all.`;

export interface PackageItem {
  serviceId: string;
  /** How many times it is in the package. */
  qty: number;
}

export interface Package {
  id: string;
  name: string;
  description: string | null;
  price: number;
  /** null: the business default. */
  priceIncludesTax: boolean | null;
  /** On sale: shown on the billing screen. */
  isActive: boolean;
  items: PackageItem[];
}

const fields = {
  name: z
    .string({ error: "Give the package a name." })
    .trim()
    .min(1, { error: "Give the package a name." })
    .max(60, { error: "Use up to 60 characters." }),
  description: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(1000, { error: "Use up to 1000 characters." }).nullable(),
  ),
  /** Up to 2 decimals. Accepts "2,500", "2500.50" or 2500. */
  price: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v),
    z.coerce
      .number({ error: "Enter the package's price." })
      .min(0, { error: "The price can't be negative." })
      .max(10_000_000, { error: "Enter at most 1,00,00,000." })
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
        error: "Use at most 2 decimals.",
      }),
  ),
  priceIncludesTax: z.boolean({ error: "Choose yes or no." }).nullable(),
  isActive: z.boolean({ error: "Choose whether it's on sale." }),
  items: z
    .array(
      z
        .object({
          serviceId: z.uuid({ error: "Choose a service." }),
          qty: z.coerce
            .number({ error: "Enter how many times." })
            .int({ error: "Use a whole number." })
            .min(1, { error: "Use 1 or more." })
            .max(PACKAGE_MAX_SERVICES, { error: `Use at most ${PACKAGE_MAX_SERVICES}.` })
            .default(1),
        })
        .strict(),
      { error: "Choose the services." },
    )
    .refine((items) => new Set(items.map((i) => i.serviceId)).size === items.length, {
      error: "List each service once, with how many times.",
    })
    .refine(
      (items) => {
        const total = items.reduce((sum, i) => sum + i.qty, 0);
        return total >= PACKAGE_MIN_SERVICES && total <= PACKAGE_MAX_SERVICES;
      },
      { error: SIZE },
    ),
};

/** POST /api/v1/packages. */
export const packageSchema = z
  .object({
    name: fields.name,
    description: fields.description.optional(),
    price: fields.price,
    priceIncludesTax: fields.priceIncludesTax.optional(),
    isActive: fields.isActive.default(true),
    items: fields.items,
  })
  .strict();
export type PackageInput = z.infer<typeof packageSchema>;

/** PATCH /api/v1/packages/{id}: any field; items replaces the whole list. */
export const updatePackageSchema = z
  .object({
    name: fields.name.optional(),
    description: fields.description.optional(),
    price: fields.price.optional(),
    priceIncludesTax: fields.priceIncludesTax.optional(),
    isActive: fields.isActive.optional(),
    items: fields.items.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined), {
    error: "Send at least one change.",
  });
export type UpdatePackageInput = z.infer<typeof updatePackageSchema>;

/** GET /api/v1/packages: on sale only, unless includeInactive. */
export const listPackagesQuerySchema = z.object({
  includeInactive: z
    .enum(["true", "false"], { error: "Use true or false." })
    .optional()
    .transform((v) => v === "true"),
});
export type ListPackagesQuery = Partial<z.infer<typeof listPackagesQuerySchema>>;

/** What its services cost on their own (base prices); null when one was removed. */
export function separatePrice(
  items: readonly PackageItem[],
  priceOf: ReadonlyMap<string, number>,
): number | null {
  let paise = 0;
  for (const item of items) {
    const price = priceOf.get(item.serviceId);
    if (price === undefined) return null;
    paise += Math.round(price * 100) * item.qty;
  }
  return paise / 100;
}
