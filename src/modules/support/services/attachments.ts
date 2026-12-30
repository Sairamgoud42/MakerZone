/**
 * Support ticket attachments (Task 12.2), for the business and for platform
 * support. Like other uploads (Task 6.11):
 *
 *   1. prepare: the database checks who may add one, the ticket, the type and
 *      the size, and picks the path; Storage signs an upload URL for that path
 *      only. The bytes go straight from the browser to Storage.
 *   2. add: the path is checked first (this ticket's folder); then the first
 *      bytes are read and the real type told from them (MIME sniffing). A file
 *      whose content isn't an allowed type is deleted. The database then
 *      records it from the type and size Storage saw.
 *   3. Downloads: the database says whether the caller may see it; the server
 *      makes a 5-minute signed URL.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { FILE_TYPES, sniffFileType } from "@/modules/core";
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
  ATTACHMENT_TYPES,
  attachmentPathPattern,
  type AddAttachmentInput,
  type AdminAddAttachmentInput,
  type AttachmentLink,
  type AttachmentUpload,
  type AttachmentUploadUrlInput,
} from "../attachments";
import { supportError } from "./errors";
import { parse } from "./parse";

type Client = SupabaseClient<Database>;

const preparedSchema = z.object({ path: z.string(), max_bytes: z.coerce.number() });
const fileSchema = z.object({ path: z.string(), mime: z.string(), name: z.string() });

async function signUpload(data: unknown, what: string): Promise<AttachmentUpload> {
  const prepared = parse(preparedSchema, data, what);
  const signed = await createSignedUploadUrl(TENANT_BUCKET, prepared.path);
  return {
    path: prepared.path,
    uploadUrl: signed.url,
    token: signed.token,
    bucket: TENANT_BUCKET,
    maxBytes: prepared.max_bytes,
  };
}

/**
 * The bytes must be what the name says: an allowed type whose extension
 * matches the path. Otherwise the object is deleted.
 */
async function checkContent(path: string, pattern: RegExp) {
  if (!pattern.test(path)) {
    throw new AppError("VALIDATION_FAILED", {
      message: "Upload the file to the path the upload URL was made for.",
      details: {
        issues: [{ path: "path", message: "This is not an upload path for this ticket." }],
      },
    });
  }
  const start = await readObjectStart(TENANT_BUCKET, path);
  if (start === null) {
    throw new AppError("NOT_FOUND", {
      message: "The upload was not found. Upload the file again.",
    });
  }
  const sniffed = sniffFileType(start);
  const ext = path.slice(path.lastIndexOf(".") + 1);
  if (
    !sniffed ||
    !(ATTACHMENT_TYPES as readonly string[]).includes(sniffed) ||
    FILE_TYPES[sniffed].ext !== ext
  ) {
    await removeObjects(TENANT_BUCKET, [path]);
    throw new AppError("VALIDATION_FAILED", {
      message: "The file's content isn't a PDF, PNG, JPEG or WebP file.",
      details: { issues: [{ path: "file", message: "Use a PDF, PNG, JPEG or WebP file." }] },
    });
  }
}

async function link(data: unknown, what: string, download: boolean): Promise<AttachmentLink> {
  const file = parse(fileSchema, data, what);
  const url = await createSignedDownloadUrl(TENANT_BUCKET, file.path, {
    downloadName: download ? file.name : undefined,
  });
  return { url, expiresAt: new Date(Date.now() + DOWNLOAD_URL_SECONDS * 1000).toISOString() };
}

// ── For the business ───────────────────────────────────────────────────────

export async function prepareAttachment(
  client: Client,
  tenantId: string,
  ticketId: string,
  input: AttachmentUploadUrlInput,
): Promise<AttachmentUpload> {
  const { data, error } = await client.rpc("prepare_support_attachment", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
    p_data: { mime: input.mime, size: input.size },
  });
  if (error) throw supportError(error);
  return signUpload(data, "prepare_support_attachment");
}

/** Returns the attachment's id. */
export async function addAttachment(
  client: Client,
  tenantId: string,
  ticketId: string,
  input: AddAttachmentInput,
): Promise<string> {
  await checkContent(input.path, attachmentPathPattern(tenantId, ticketId));
  const { data, error } = await client.rpc("add_support_attachment", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
    p_data: { path: input.path, ...(input.name ? { name: input.name } : {}) },
  });
  if (error) throw supportError(error);
  return data;
}

/** A 5-minute link to a file the caller may see; `download` saves it under its name. */
export async function attachmentLink(
  client: Client,
  tenantId: string,
  ticketId: string,
  attachmentId: string,
  { download = false }: { download?: boolean } = {},
): Promise<AttachmentLink> {
  const { data, error } = await client.rpc("support_attachment_file", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
    p_attachment_id: attachmentId,
  });
  if (error) throw supportError(error);
  return link(data, "support_attachment_file", download);
}

// ── For platform support ───────────────────────────────────────────────────

const ANY_TENANT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export async function adminPrepareAttachment(
  client: Client,
  ticketId: string,
  input: AttachmentUploadUrlInput,
): Promise<AttachmentUpload> {
  const { data, error } = await client.rpc("admin_prepare_support_attachment", {
    p_ticket_id: ticketId,
    p_data: { mime: input.mime, size: input.size },
  });
  if (error) throw supportError(error);
  return signUpload(data, "admin_prepare_support_attachment");
}

/** internal: for support only, never shown to the business. Returns the attachment's id. */
export async function adminAddAttachment(
  client: Client,
  ticketId: string,
  input: AdminAddAttachmentInput,
): Promise<string> {
  // The ticket's business is checked by the database; the folder is the ticket's.
  await checkContent(input.path, attachmentPathPattern(ANY_TENANT, ticketId));
  const { data, error } = await client.rpc("admin_add_support_attachment", {
    p_ticket_id: ticketId,
    p_data: {
      path: input.path,
      internal: input.internal,
      ...(input.name ? { name: input.name } : {}),
    },
  });
  if (error) throw supportError(error);
  return data;
}

export async function adminAttachmentLink(
  client: Client,
  ticketId: string,
  attachmentId: string,
  { download = false }: { download?: boolean } = {},
): Promise<AttachmentLink> {
  const { data, error } = await client.rpc("admin_support_attachment_file", {
    p_ticket_id: ticketId,
    p_attachment_id: attachmentId,
  });
  if (error) throw supportError(error);
  return link(data, "admin_support_attachment_file", download);
}
