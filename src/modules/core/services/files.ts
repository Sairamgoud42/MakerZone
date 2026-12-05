/**
 * Files (FR-CORE-10, Task 6.11): uploads through signed URLs, attached to a
 * record (a customer's documents, …) and read through short-lived signed URLs.
 *
 *   1. prepareUpload: prepare_file_upload() checks the permission, the record,
 *      the type and the size and picks the path; Storage signs an upload URL
 *      for that path only. The bytes go straight from the browser to Storage.
 *   2. registerUpload: the path is checked first (this business, this record);
 *      then the first bytes are read and the real type told from them (MIME
 *      sniffing). A file whose content isn't an allowed type is deleted.
 *      register_file() then records it from the type and size Storage saw.
 *   3. Reads go through RLS (who may see the record); downloads through
 *      5-minute signed URLs.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { formatBytes } from "@/lib/format-bytes";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import {
  DOWNLOAD_URL_SECONDS,
  TENANT_BUCKET,
  createSignedDownloadUrl,
  createSignedUploadUrl,
  readObjectStart,
  removeObjects,
} from "@/services/storage";
import type { Database } from "@/types/database";

import {
  FILE_PURPOSE_RULES,
  FILE_TYPES,
  sniffFileType,
  uploadPathPattern,
  type FilePurpose,
  type ListFilesQuery,
  type RegisterFileInput,
  type UploadUrlInput,
} from "../files";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    // The plan's file storage is full (prepare_file_upload, or the files trigger).
    MZ016: (e) => {
      const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
      return new AppError("QUOTA_EXCEEDED", {
        message: Number.isFinite(limit)
          ? `Your plan allows ${formatBytes(limit)} of file storage. Remove files you no longer need, or upgrade.`
          : "Your plan's file storage is full. Remove files you no longer need, or upgrade.",
        details: { metric: "storage_bytes", ...(Number.isFinite(limit) ? { limit } : {}) },
        cause: e,
      });
    },
  },
};
const fileError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

export interface StoredFile {
  id: string;
  purpose: FilePurpose | null;
  entityType: string | null;
  entityId: string | null;
  /** The name it was uploaded with, else "file.pdf". */
  name: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: string | null;
}

const COLUMNS =
  "id, purpose, entity_type, entity_id, original_name, mime, size_bytes, created_at, uploaded_by, bucket, path";

type Row = Pick<
  Database["public"]["Tables"]["files"]["Row"],
  | "id"
  | "purpose"
  | "entity_type"
  | "entity_id"
  | "original_name"
  | "mime"
  | "size_bytes"
  | "created_at"
  | "uploaded_by"
  | "bucket"
  | "path"
>;

function toFile(r: Row): StoredFile {
  const ext = FILE_TYPES[r.mime as keyof typeof FILE_TYPES]?.ext ?? "bin";
  return {
    id: r.id,
    purpose: (r.purpose as FilePurpose | null) ?? null,
    entityType: r.entity_type,
    entityId: r.entity_id,
    name: r.original_name ?? `file.${ext}`,
    mime: r.mime,
    sizeBytes: Number(r.size_bytes),
    createdAt: r.created_at,
    uploadedBy: r.uploaded_by,
  };
}

async function fileRow(client: Client, tenantId: string, id: string): Promise<Row> {
  const { data, error } = await client
    .from("files")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw fileError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "File not found." });
  return data;
}

// ── Uploading ──────────────────────────────────────────────────────────────

export interface UploadTicket {
  /** Send this back to registerUpload once the file is uploaded. */
  path: string;
  /** PUT the file here (Content-Type: the file's type), within 2 hours. */
  uploadUrl: string;
  /** For supabase-js: storage.from("tenant-files").uploadToSignedUrl(path, token, file). */
  token: string;
  bucket: string;
  maxBytes: number;
}

const preparedSchema = z.object({ path: z.string(), max_bytes: z.coerce.number() });

export async function prepareUpload(
  client: Client,
  tenantId: string,
  input: UploadUrlInput,
): Promise<UploadTicket> {
  const { data, error } = await client.rpc("prepare_file_upload", {
    p_tenant_id: tenantId,
    p_data: {
      purpose: input.purpose,
      entity_id: input.entityId,
      mime: input.mime,
      size: input.size,
    },
  });
  if (error) throw fileError(error);
  const prepared = preparedSchema.safeParse(data);
  if (!prepared.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("prepare_file_upload returned an unexpected shape"),
    });
  }
  const signed = await createSignedUploadUrl(TENANT_BUCKET, prepared.data.path);
  return {
    path: prepared.data.path,
    uploadUrl: signed.url,
    token: signed.token,
    bucket: TENANT_BUCKET,
    maxBytes: prepared.data.max_bytes,
  };
}

export async function registerUpload(
  client: Client,
  tenantId: string,
  input: RegisterFileInput,
): Promise<StoredFile> {
  const rule = FILE_PURPOSE_RULES[input.purpose];
  // Only this business's uploads for this record are ever read or deleted here.
  if (!uploadPathPattern(input.purpose, tenantId, input.entityId)?.test(input.path)) {
    throw new AppError("VALIDATION_FAILED", {
      message: "Upload the file to the path the upload URL was made for.",
      details: {
        issues: [{ path: "path", message: "This is not an upload path for this record." }],
      },
    });
  }

  const start = await readObjectStart(TENANT_BUCKET, input.path);
  if (start === null) {
    throw new AppError("NOT_FOUND", {
      message: "The upload was not found. Upload the file again.",
    });
  }
  const sniffed = sniffFileType(start);
  const ext = input.path.slice(input.path.lastIndexOf(".") + 1);
  if (!sniffed || !rule.types.includes(sniffed) || FILE_TYPES[sniffed].ext !== ext) {
    await removeObjects(TENANT_BUCKET, [input.path]);
    throw new AppError("VALIDATION_FAILED", {
      message: `The file's content isn't ${rule.label}. Use ${rule.label}.`,
      details: { issues: [{ path: "file", message: `Use ${rule.label}.` }] },
    });
  }

  const { data: id, error } = await client.rpc("register_file", {
    p_tenant_id: tenantId,
    p_data: {
      purpose: input.purpose,
      entity_id: input.entityId,
      path: input.path,
      ...(input.name ? { name: input.name } : {}),
    },
  });
  if (error) {
    // Over the storage limit by the time it was recorded (another upload got
    // there first): the bytes would sit in storage uncounted, so they go.
    if (error.code === "MZ016") await removeObjects(TENANT_BUCKET, [input.path]);
    throw fileError(error);
  }
  return toFile(await fileRow(client, tenantId, id));
}

// ── Reading ────────────────────────────────────────────────────────────────

/** A record's files, newest first (RLS: only if the caller may see the record). */
export async function listFiles(
  client: Client,
  tenantId: string,
  query: ListFilesQuery,
): Promise<StoredFile[]> {
  const { data, error } = await client
    .from("files")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("purpose", query.purpose)
    .eq("entity_id", query.entityId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw fileError(error);
  return (data ?? []).map(toFile);
}

/** NOT_FOUND for a missing, removed or invisible file. */
export async function getFile(client: Client, tenantId: string, id: string): Promise<StoredFile> {
  return toFile(await fileRow(client, tenantId, id));
}

export interface FileLink {
  url: string;
  expiresAt: string;
}

/** A 5-minute link to the file; `download` makes browsers save it under its name. */
export async function getFileLink(
  client: Client,
  tenantId: string,
  id: string,
  { download = false }: { download?: boolean } = {},
): Promise<FileLink> {
  const row = await fileRow(client, tenantId, id);
  const url = await createSignedDownloadUrl(row.bucket, row.path, {
    downloadName: download ? toFile(row).name : undefined,
  });
  return { url, expiresAt: new Date(Date.now() + DOWNLOAD_URL_SECONDS * 1000).toISOString() };
}

export async function removeFile(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("remove_file", { p_file_id: id });
  if (error) throw fileError(error);
}
