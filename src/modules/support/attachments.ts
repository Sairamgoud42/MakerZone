/**
 * Support ticket attachments (Task 12.2): a screenshot or a PDF, from the
 * business or from platform support. Client-safe. The database checks the
 * same rules again, from what Storage saw.
 */
import { z } from "zod";

import { FILE_TYPES, formatBytes, type FileType } from "@/modules/core";

export const ATTACHMENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const satisfies readonly FileType[];
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENTS_PER_TICKET = 20;
const LABEL = "a PDF, PNG, JPEG or WebP file";

export interface TicketAttachment {
  id: string;
  name: string;
  mime: AttachmentType;
  sizeBytes: number;
  authorType: "member" | "support";
  /** "MakerZone support" for support's files, to the business. */
  authorName: string | null;
  /** Support's own files, never shown to the business. */
  isInternal: boolean;
  createdAt: string;
}

export interface AttachmentUpload {
  /** Send this back to add the file once it is uploaded. */
  path: string;
  /** PUT the file here (Content-Type: the file's type), within 2 hours. */
  uploadUrl: string;
  /** For supabase-js: storage.from(bucket).uploadToSignedUrl(path, token, file). */
  token: string;
  bucket: string;
  maxBytes: number;
}

export interface AttachmentLink {
  url: string;
  expiresAt: string;
}

/** For the file picker. */
export const ATTACHMENT_ACCEPT = ATTACHMENT_TYPES.join(",");

const isAttachmentType = (type: string): type is AttachmentType =>
  (ATTACHMENT_TYPES as readonly string[]).includes(type);

/** What is wrong with a picked file before uploading it, or null. */
export function attachmentProblem(file: { type: string; size: number }): string | null {
  if (!isAttachmentType(file.type)) return `Use ${LABEL}.`;
  if (file.size <= 0) return "The file is empty.";
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return `The file must be at most ${formatBytes(ATTACHMENT_MAX_BYTES)}.`;
  }
  return null;
}

/** Where a ticket's files are stored: {tenant}/support/{ticket}/{uuid}.{ext}. */
export function attachmentPathPattern(tenantId: string, ticketId: string): RegExp {
  const exts = [...new Set(ATTACHMENT_TYPES.map((t) => FILE_TYPES[t].ext))].join("|");
  return new RegExp(
    `^${tenantId}/support/${ticketId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(${exts})$`,
  );
}

/** POST …/tickets/{id}/attachments/upload-url */
export const attachmentUploadUrlSchema = z
  .object({
    mime: z.enum(ATTACHMENT_TYPES, { error: `Use ${LABEL}.` }),
    size: z
      .number({ error: "Give the file's size in bytes." })
      .int({ error: "Give the file's size in bytes." })
      .min(1, { error: "The file is empty." })
      .max(ATTACHMENT_MAX_BYTES, {
        error: `The file must be at most ${formatBytes(ATTACHMENT_MAX_BYTES)}.`,
      }),
  })
  .strict();
export type AttachmentUploadUrlInput = z.infer<typeof attachmentUploadUrlSchema>;

const path = z.string({ error: "Give the upload's path." }).min(1).max(300);
const name = z
  .string({ error: "Give the file's name as text." })
  .max(255, { error: "Use up to 255 characters." })
  .optional();

/** POST /api/v1/support/tickets/{id}/attachments */
export const addAttachmentSchema = z.object({ path, name }).strict();
export type AddAttachmentInput = z.infer<typeof addAttachmentSchema>;

/** POST /api/v1/admin/support/tickets/{id}/attachments */
export const adminAddAttachmentSchema = z
  .object({
    path,
    name,
    internal: z.boolean({ error: "Choose whether the business sees it." }).default(false),
  })
  .strict();
export type AdminAddAttachmentInput = z.infer<typeof adminAddAttachmentSchema>;

/** GET …/attachments/{id}/content?download=1 */
export const attachmentContentQuerySchema = z.object({ download: z.stringbool().optional() });
