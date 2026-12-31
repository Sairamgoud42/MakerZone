/**
 * Platform settings (FR-SA-11): the known keys and the shape of each value.
 * Client-safe. app_private.check_setting_value() enforces the same rules in
 * the database; new settings arrive by migration (seeded), never via the API.
 */
import { z } from "zod";

export const BANNER_LEVELS = ["info", "warning", "critical"] as const;
export type BannerLevel = (typeof BANNER_LEVELS)[number];

const banner = z
  .object({
    enabled: z.boolean(),
    message: z.string().trim().max(300),
    level: z.enum(BANNER_LEVELS),
  })
  .refine((v) => !v.enabled || v.message.length > 0, {
    path: ["message"],
    error: "Write the message to show.",
  });
export type MaintenanceBanner = z.infer<typeof banner>;

/** Text that may be cleared: blank means not set (null). */
const optionalText = (schema: z.ZodString) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable());

/** GSTIN: state code, PAN, entity number, Z, check character (15 characters). */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const SETTINGS = {
  "billing.gst_rate_percent": {
    label: "GST rate on platform invoices (%)",
    kind: "number",
    schema: z.coerce.number().min(0).max(100),
  },
  "billing.upgrade_credit_percent": {
    label: "Upgrade credit: share of the unused period refunded (%)",
    kind: "number",
    schema: z.coerce.number().min(0).max(100),
  },
  // Printed on the platform's GST invoices (Task 9.5). None are issued until
  // the four are set.
  "billing.seller_legal_name": {
    label: "Invoices: the platform's legal name",
    kind: "text",
    schema: optionalText(
      z
        .string()
        .trim()
        .max(200)
        .regex(/^[^\r\n]*$/, { error: "One line." }),
    ),
  },
  "billing.seller_gstin": {
    label: "Invoices: the platform's GSTIN",
    kind: "text",
    schema: optionalText(
      z.string().trim().toUpperCase().regex(GSTIN, { error: "Enter a GSTIN (15 characters)." }),
    ),
  },
  "billing.seller_address": {
    label: "Invoices: the platform's registered address",
    kind: "text",
    schema: optionalText(z.string().trim().max(300)),
  },
  "billing.sac_code": {
    label: "Invoices: SAC code of the subscription",
    kind: "text",
    schema: optionalText(
      z
        .string()
        .trim()
        .regex(/^99[0-9]{4}$/, { error: "A SAC code: 6 digits starting with 99." }),
    ),
  },
  "tenants.max_owned_per_user": {
    label: "Businesses one person may own",
    kind: "number",
    schema: z.coerce.number().int().min(1).max(100),
  },
  "email.sender_name": {
    label: "Email sender name",
    kind: "text",
    schema: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^<>"\r\n]*$/, { error: "Just a name, no address." }),
  },
  "support.email": {
    label: "Support email",
    kind: "text",
    schema: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      z
        .string()
        .trim()
        .pipe(z.email({ error: "Enter an email address." }))
        .nullable(),
    ),
  },
  "support.phone": {
    label: "Support phone",
    kind: "text",
    schema: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      z
        .string()
        .trim()
        .regex(/^\+?[0-9 ]{7,20}$/, { error: "Enter a phone number." })
        .nullable(),
    ),
  },
  // Named in the Privacy Policy as whom to write to about personal data
  // (Task 12.8, DPDP Act). Without the email, the support email is shown.
  "legal.grievance_officer": {
    label: "Privacy Policy: grievance officer (name and title)",
    kind: "text",
    schema: optionalText(
      z
        .string()
        .trim()
        .max(200)
        .regex(/^[^\r\n]*$/, { error: "One line." }),
    ),
  },
  "legal.grievance_email": {
    label: "Privacy Policy: grievance email",
    kind: "text",
    schema: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : v),
      z
        .string()
        .trim()
        .pipe(z.email({ error: "Enter an email address." }))
        .nullable(),
    ),
  },
  "ops.maintenance_banner": {
    label: "Maintenance banner",
    kind: "banner",
    schema: banner,
  },
} as const satisfies Record<
  string,
  { label: string; kind: "number" | "text" | "banner"; schema: z.ZodType }
>;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

/** PUT /api/v1/admin/settings/{key} { value, reason }: the value is checked against the key. */
export const setSettingSchema = z.object({
  value: z.unknown(),
  reason: z
    .string({ error: "Give a reason." })
    .trim()
    .min(3, { error: "Give a reason (at least 3 characters)." })
    .max(500),
});

/** Parses a value for a key (throws a ZodError → VALIDATION_FAILED). */
export function parseSettingValue(key: SettingKey, value: unknown): unknown {
  return SETTINGS[key].schema.parse(value);
}
