/**
 * Branding settings (FR-BA-03): logo and favicon rules, and the full branding
 * form schema (app name, colours, theme, email sender name, invoice footer).
 * Client-safe. The same rules are enforced by set_branding_file() from the
 * type and size the storage API recorded; these give early, friendly errors.
 */
import { z } from "zod";

import { brandingSchema } from "./onboarding";

export const BRANDING_FILE_KINDS = ["logo", "favicon"] as const;
export type BrandingFileKind = (typeof BRANDING_FILE_KINDS)[number];

export const BRANDING_BUCKET = "tenant-files";

interface FileRule {
  /** MIME type → file extension used in the storage path. */
  types: Record<string, string>;
  maxBytes: number;
  label: string;
  hint: string;
}

export const BRANDING_FILE_RULES: Record<BrandingFileKind, FileRule> = {
  logo: {
    types: { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" },
    maxBytes: 1024 * 1024,
    label: "Logo",
    hint: "PNG, JPEG or WebP, up to 1 MB. A wide logo on a transparent background works best.",
  },
  favicon: {
    types: { "image/png": "png", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico" },
    maxBytes: 256 * 1024,
    label: "Favicon",
    hint: "The small icon in the browser tab. Square PNG or ICO, up to 256 KB.",
  },
};

export const brandingFileKindSchema = z.enum(BRANDING_FILE_KINDS, {
  error: "Choose logo or favicon.",
});

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${bytes / 1024 / 1024} MB` : `${bytes / 1024} KB`;

/** The reason a file can't be used, or null when it can. */
export function brandingFileProblem(
  kind: BrandingFileKind,
  file: { type: string; size: number },
): string | null {
  const rule = BRANDING_FILE_RULES[kind];
  if (!(file.type in rule.types)) {
    return kind === "logo" ? "Use a PNG, JPEG or WebP image." : "Use a PNG or ICO image.";
  }
  if (file.size <= 0) return "This file is empty.";
  if (file.size > rule.maxBytes) return `The image must be at most ${sizeLabel(rule.maxBytes)}.`;
  return null;
}

/** {tenant}/branding/{kind}/{uuid}.{ext}: the only path set_branding_file() accepts. */
export function brandingFilePath(
  tenantId: string,
  kind: BrandingFileKind,
  type: string,
  id: string,
): string {
  const ext = BRANDING_FILE_RULES[kind].types[type];
  if (!ext) throw new Error(`unsupported ${kind} type: ${type}`);
  return `${tenantId}/branding/${kind}/${id}.${ext}`;
}

export const attachBrandingFileSchema = z.object({
  path: z
    .string({ error: "Upload the file first." })
    .min(1, { error: "Upload the file first." })
    .max(1024),
});
export type AttachBrandingFileInput = z.infer<typeof attachBrandingFileSchema>;

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** The settings page form: everything except the files. */
export const brandingSettingsSchema = brandingSchema.extend({
  emailFromName: z.preprocess(
    blankToNull,
    z.string().trim().max(100, { error: "Use up to 100 characters." }).nullable(),
  ),
  invoiceFooter: z.preprocess(
    blankToNull,
    z.string().trim().max(1000, { error: "Use up to 1000 characters." }).nullable(),
  ),
});
export type BrandingSettingsInput = z.infer<typeof brandingSettingsSchema>;

/**
 * Where a business's logo or favicon is served (Task 12.5), on any of our
 * hosts: GET /api/branding/{slug}/{kind}?v={version}. The version (from the
 * public site) changes with the image, so the address can be cached long.
 */
export function brandingImagePath(slug: string, kind: BrandingFileKind, version: string): string {
  return `/api/branding/${encodeURIComponent(slug)}/${kind}?v=${encodeURIComponent(version)}`;
}

/**
 * The business's team sign-in (Task 12.5), on the app host: its name, logo and
 * colour on our sign-in page. The business's own /login redirects here; the
 * workspace stays on the app host, where the session cookies live.
 */
export function teamSignInPath(slug: string): string {
  return `/login?business=${encodeURIComponent(slug)}`;
}
