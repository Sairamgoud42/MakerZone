/**
 * Data exports for the business's owners (Task 12.6), through the database
 * functions, which check that the caller is an active owner past their
 * authenticator, and audit. The ZIP files are in a private bucket: a
 * download is a 5-minute signed link, made on each click.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import { createSignedDownloadUrl, DATA_EXPORT_BUCKET } from "@/services/storage";
import type { Database } from "@/types/database";

import { DATA_EXPORT_STATUSES, dataExportFileName, type DataExport } from "../exports";

type Client = SupabaseClient<Database>;

const sentence = (message: string) => (/[.!?]$/.test(message) ? message : `${message}.`);

/** Database errors of the export functions → AppError. */
export function exportError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "42501": (e) =>
        new AppError("FORBIDDEN", {
          message: "Only the business's owners can export its data.",
          cause: e,
        }),
      P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
      // One at a time.
      MZ035: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
      // 3 a day.
      MZ036: (e) => new AppError("RATE_LIMITED", { message: sentence(e.message), cause: e }),
      // Expired, or not ready.
      MZ037: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    },
  });
}

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      message: `${fn} returned an unexpected shape`,
      cause: parsed.error,
    });
  }
  return parsed.data;
}

const summarySchema = z
  .object({
    tables: z.number(),
    rows: z.number(),
    files: z.number(),
    missing_files: z.number(),
    bytes: z.number(),
  })
  .transform((s) => ({
    tables: s.tables,
    rows: s.rows,
    files: s.files,
    missingFiles: s.missing_files,
    bytes: s.bytes,
  }));

const exportSchema = z
  .object({
    id: z.string(),
    status: z.enum(DATA_EXPORT_STATUSES),
    requested_at: z.string(),
    requested_by: z.string().nullable(),
    completed_at: z.string().nullable(),
    expires_at: z.string().nullable(),
    parts: z.array(z.object({ number: z.number(), size_bytes: z.number() })),
    // Empty until it is ready.
    summary: summarySchema.nullable().catch(null),
    error: z.string().nullable(),
  })
  .transform((e): DataExport => ({
    id: e.id,
    status: e.status,
    requestedAt: e.requested_at,
    requestedBy: e.requested_by,
    completedAt: e.completed_at,
    expiresAt: e.expires_at,
    parts: e.parts.map((p) => ({ number: p.number, sizeBytes: p.size_bytes })),
    summary: e.summary,
    error: e.error,
  }));

const downloadSchema = z.object({
  path: z.string().min(1),
  parts: z.number(),
  requested_at: z.string(),
});

/** Asks for an export (owners only). Returns its id; the job makes it. */
export async function requestDataExport(client: Client, tenantId: string): Promise<string> {
  const { data, error } = await client.rpc("request_data_export", { p_tenant_id: tenantId });
  if (error) throw exportError(error);
  return data;
}

/** The latest 10, newest first (owners only). */
export async function listDataExports(client: Client, tenantId: string): Promise<DataExport[]> {
  const { data, error } = await client.rpc("list_data_exports", { p_tenant_id: tenantId });
  if (error) throw exportError(error);
  return parse(z.array(exportSchema), data, "list_data_exports");
}

/** A 5-minute link to part `part` of a ready export (owners only; audited). */
export async function dataExportPartLink(
  client: Client,
  tenant: { id: string; slug: string },
  id: string,
  part: number,
): Promise<string> {
  const { data, error } = await client.rpc("data_export_download", {
    p_tenant_id: tenant.id,
    p_id: id,
    p_part: part,
  });
  if (error) throw exportError(error);
  const found = parse(downloadSchema, data, "data_export_download");
  return createSignedDownloadUrl(DATA_EXPORT_BUCKET, found.path, {
    downloadName: dataExportFileName(tenant.slug, found.requested_at, part, found.parts),
  });
}
