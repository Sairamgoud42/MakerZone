/**
 * Branding (FR-BA-03): app name, colours, theme, email sender name, invoice
 * footer, logo and favicon. Reads go through RLS (members of the business);
 * writes through update_tenant_branding / set_branding_file /
 * remove_branding_file, which check business_admin.settings.update and audit.
 *
 * The images live in the private tenant-files bucket, so they are shown
 * through short-lived signed URLs made here. Customers, emails and the team
 * sign-in page get them from /api/branding (Task 12.5), with the service role.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import {
  BRANDING_BUCKET,
  brandingImagePath,
  type BrandingFileKind,
  type BrandingSettingsInput,
} from "../branding";

type Client = SupabaseClient<Database>;

/** Long enough for a settings session; pages re-sign on every render. */
const SIGNED_URL_SECONDS = 60 * 60;

const issue = (path: string, message: string) => ({ path, message });

const ERRORS: DatabaseErrorOptions = {
  fields: {
    tenant_branding_app_name_length: issue("appName", "Use 1–60 characters."),
    tenant_branding_primary_colour_format: issue("primaryColour", "Use a colour like #7c3aed."),
    tenant_branding_secondary_colour_format: issue("secondaryColour", "Use a colour like #7c3aed."),
    tenant_branding_theme_check: issue("theme", "Choose a theme."),
    tenant_branding_email_from_name_length: issue("emailFromName", "Use up to 100 characters."),
    tenant_branding_invoice_footer_length: issue("invoiceFooter", "Use up to 1000 characters."),
  },
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

/** "the image must be …" → "The image must be …." */
function sentence(message: string): string {
  const text = message.charAt(0).toUpperCase() + message.slice(1);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

const brandingError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

export interface BrandingImage {
  fileId: string;
  path: string;
  mime: string;
  sizeBytes: number;
  /** Signed URL, valid for an hour; null when signing failed or was not asked for. */
  url: string | null;
}

export interface Branding {
  appName: string | null;
  primaryColour: string | null;
  secondaryColour: string | null;
  theme: "system" | "light" | "dark";
  emailFromName: string | null;
  invoiceFooter: string | null;
  logo: BrandingImage | null;
  favicon: BrandingImage | null;
}

/** `signUrls: false` skips the signed URLs (documents read the bytes instead). */
export async function getBranding(
  client: Client,
  tenantId: string,
  { signUrls = true }: { signUrls?: boolean } = {},
): Promise<Branding> {
  const { data: row, error } = await client
    .from("tenant_branding")
    .select(
      "app_name, primary_colour, secondary_colour, theme, email_from_name, invoice_footer, logo_file_id, favicon_file_id",
    )
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw brandingError(error);
  if (!row) throw new AppError("NOT_FOUND", { message: "Business not found." });

  const ids = [row.logo_file_id, row.favicon_file_id].filter((id): id is string => id !== null);
  const images = new Map<string, BrandingImage>();
  if (ids.length > 0) {
    const files = await client
      .from("files")
      .select("id, path, mime, size_bytes")
      .eq("tenant_id", tenantId)
      .in("id", ids);
    if (files.error) throw brandingError(files.error);
    const rows = files.data ?? [];
    const signed =
      signUrls && rows.length > 0
        ? await client.storage.from(BRANDING_BUCKET).createSignedUrls(
            rows.map((f) => f.path),
            SIGNED_URL_SECONDS,
          )
        : { data: [] };
    const urls = new Map(
      (signed.data ?? []).flatMap((s) => (s.path && s.signedUrl ? [[s.path, s.signedUrl]] : [])),
    );
    for (const f of rows) {
      images.set(f.id, {
        fileId: f.id,
        path: f.path,
        mime: f.mime,
        sizeBytes: f.size_bytes,
        url: urls.get(f.path) ?? null,
      });
    }
  }

  const theme = row.theme;
  return {
    appName: row.app_name,
    primaryColour: row.primary_colour,
    secondaryColour: row.secondary_colour,
    theme: theme === "light" || theme === "dark" ? theme : "system",
    emailFromName: row.email_from_name,
    invoiceFooter: row.invoice_footer,
    logo: (row.logo_file_id && images.get(row.logo_file_id)) || null,
    favicon: (row.favicon_file_id && images.get(row.favicon_file_id)) || null,
  };
}

/**
 * An image's bytes, for documents such as PDF invoices. Null when it can't be
 * read: a document is still produced, without the image.
 */
export async function downloadBrandingImage(
  client: Client,
  image: Pick<BrandingImage, "path" | "mime">,
): Promise<{ data: Uint8Array; mime: string } | null> {
  const { data, error } = await client.storage.from(BRANDING_BUCKET).download(image.path);
  if (error || !data) return null;
  return { data: new Uint8Array(await data.arrayBuffer()), mime: image.mime };
}

export async function updateBrandingSettings(
  client: Client,
  tenantId: string,
  input: BrandingSettingsInput,
): Promise<void> {
  const { error } = await client.rpc("update_tenant_branding", {
    p_tenant_id: tenantId,
    p_changes: {
      app_name: input.appName,
      primary_colour: input.primaryColour,
      secondary_colour: input.secondaryColour,
      theme: input.theme,
      email_from_name: input.emailFromName,
      invoice_footer: input.invoiceFooter,
    },
  });
  if (error) throw brandingError(error);
}

/** Attaches an image already uploaded to {tenant}/branding/{kind}/…; returns the file id. */
export async function setBrandingFile(
  client: Client,
  tenantId: string,
  kind: BrandingFileKind,
  path: string,
): Promise<string> {
  const { data, error } = await client.rpc("set_branding_file", {
    p_tenant_id: tenantId,
    p_kind: kind,
    p_path: path,
  });
  if (error) throw brandingError(error);
  return data;
}

export async function removeBrandingFile(
  client: Client,
  tenantId: string,
  kind: BrandingFileKind,
): Promise<void> {
  const { error } = await client.rpc("remove_branding_file", {
    p_tenant_id: tenantId,
    p_kind: kind,
  });
  if (error) throw brandingError(error);
}

// ── White label (Task 12.5): the service role, for public images and auth emails ──

const imageSchema = z.object({ path: z.string(), mime: z.string(), version: z.string() });

export interface PublicBrandingImage {
  data: Uint8Array;
  mime: string;
  /** The current version: brandingImagePath() with it is cached long. */
  version: string;
}

/**
 * An active business's logo or favicon, for GET /api/branding/{slug}/{kind}.
 * Null without one (or a business that isn't active).
 */
export async function readPublicBrandingImage(
  slug: string,
  kind: BrandingFileKind,
): Promise<PublicBrandingImage | null> {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin.rpc("branding_image", { p_slug: slug, p_kind: kind });
  if (error) throw brandingError(error);
  if (data === null) return null;
  const image = imageSchema.parse(data);
  const file = await downloadBrandingImage(admin, image);
  return file ? { ...file, version: image.version } : null;
}

const emailBrandingSchema = z
  .object({
    tenant_id: z.string(),
    slug: z.string(),
    name: z.string(),
    email_from_name: z.string(),
    primary_colour: z.string().nullable(),
    logo_version: z.string().nullable(),
  })
  .transform((b) => ({
    tenantId: b.tenant_id,
    slug: b.slug,
    name: b.name,
    emailFromName: b.email_from_name,
    primaryColour: b.primary_colour,
    logoVersion: b.logo_version,
  }));
/** A business's branding on the emails we send for it: invitations, auth emails. */
export type EmailBranding = z.output<typeof emailBrandingSchema>;

/** An active business's email branding, for its team invitations; null otherwise. */
export async function getEmailBranding(tenantId: string): Promise<EmailBranding | null> {
  const { data, error } = await getSupabaseAdminClient().rpc("email_branding", {
    p_tenant_id: tenantId,
  });
  if (error) throw brandingError(error);
  return data === null ? null : emailBrandingSchema.parse(data);
}

/**
 * The business's branding for an auth email to this user, or null: only for
 * its own (active or invited) team, and while the business is active. Anyone
 * may start a password reset naming any business, so nobody else's email
 * wears its branding.
 */
export async function getAuthEmailBranding(
  slug: string,
  userId: string,
): Promise<EmailBranding | null> {
  const { data, error } = await getSupabaseAdminClient().rpc("auth_email_branding", {
    p_slug: slug,
    p_user_id: userId,
  });
  if (error) throw brandingError(error);
  return data === null ? null : emailBrandingSchema.parse(data);
}

/** The logo's absolute URL, for emails; null without one. */
export function emailLogoUrl(branding: {
  slug: string;
  logoVersion: string | null;
}): string | null {
  return branding.logoVersion
    ? `${publicEnv.NEXT_PUBLIC_APP_URL}${brandingImagePath(branding.slug, "logo", branding.logoVersion)}`
    : null;
}
