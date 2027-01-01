/**
 * Files (FR-CORE-10, Task 6.11): what may be uploaded for each purpose, how
 * a file's real type is told from its first bytes, and the API's inputs.
 * Client-safe. The same rules are enforced by the database
 * (app_private.file_purpose_rules); these give early, friendly errors and
 * let the server check the content before a file is recorded.
 */
import { z } from "zod";

import { formatBytes } from "@/lib/format-bytes";
import type { PermissionKey } from "@/modules/registry";

export const FILE_PURPOSES = ["customer_document", "product_image"] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

/** Types files may have, by MIME type: the extension they are stored under and a label. */
export const FILE_TYPES = {
  "application/pdf": { ext: "pdf", label: "PDF" },
  "image/png": { ext: "png", label: "PNG image" },
  "image/jpeg": { ext: "jpg", label: "JPEG image" },
  "image/webp": { ext: "webp", label: "WebP image" },
} as const;
export type FileType = keyof typeof FILE_TYPES;

export interface FilePurposeRule {
  /** What entityId points at. */
  entityType: "customer" | "product";
  /** {tenant}/{module}/{folder}/{entityId}/{uuid}.{ext} */
  module: string;
  folder: string;
  uploadPermission: PermissionKey<"core">;
  viewPermission: PermissionKey<"core">;
  types: readonly FileType[];
  maxBytes: number;
  /** "a PDF, PNG, JPEG or WebP file" */
  label: string;
}

export const FILE_PURPOSE_RULES: Record<FilePurpose, FilePurposeRule> = {
  customer_document: {
    entityType: "customer",
    module: "core",
    folder: "customers",
    uploadPermission: "core.customer.update",
    viewPermission: "core.customer.view",
    types: ["application/pdf", "image/png", "image/jpeg", "image/webp"],
    maxBytes: 10 * 1024 * 1024,
    label: "a PDF, PNG, JPEG or WebP file",
  },
  // Task 13.1: pictures of a product (the first is its main picture).
  product_image: {
    entityType: "product",
    module: "core",
    folder: "products",
    uploadPermission: "core.product.update",
    viewPermission: "core.product.view",
    types: ["image/png", "image/jpeg", "image/webp"],
    maxBytes: 5 * 1024 * 1024,
    label: "a PNG, JPEG or WebP image",
  },
};

/** For <input type="file" accept>. */
export function acceptFor(purpose: FilePurpose): string {
  const types = FILE_PURPOSE_RULES[purpose].types;
  const exts = types.flatMap((t) =>
    t === "image/jpeg" ? [".jpg", ".jpeg"] : [`.${FILE_TYPES[t].ext}`],
  );
  return [...exts, ...types].join(",");
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);

/**
 * The type the content really is, from its first bytes (at least 12), or null
 * when it is none of the allowed types. Never trusts the name or the type the
 * browser reports.
 */
export function sniffFileType(head: Uint8Array): FileType | null {
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(head, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp"; // RIFF….WEBP
  }
  return null;
}

export { formatBytes };

/** Why a picked file can't be uploaded for this purpose, or null. */
export function fileProblem(
  purpose: FilePurpose,
  file: { type: string; size: number },
): string | null {
  const rule = FILE_PURPOSE_RULES[purpose];
  if (!(rule.types as readonly string[]).includes(file.type)) return `Use ${rule.label}.`;
  if (file.size <= 0) return "This file is empty.";
  if (file.size > rule.maxBytes) return `The file must be at most ${formatBytes(rule.maxBytes)}.`;
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The path a purpose's upload must have in this business, for this record
 * (as prepare_file_upload makes it), with the extension of its stored type.
 * Null when the ids are not uuids.
 */
export function uploadPathPattern(
  purpose: FilePurpose,
  tenantId: string,
  entityId: string,
): RegExp | null {
  if (!UUID.test(tenantId) || !UUID.test(entityId)) return null;
  const rule = FILE_PURPOSE_RULES[purpose];
  const exts = rule.types.map((t) => FILE_TYPES[t].ext).join("|");
  const uuid = UUID.source.slice(1, -1);
  return new RegExp(`^${tenantId}/${rule.module}/${rule.folder}/${entityId}/${uuid}\\.(${exts})$`);
}

const purposeSchema = z.enum(FILE_PURPOSES, { error: "Choose what the file is for." });

/** POST /api/v1/files/upload-url */
export const uploadUrlSchema = z
  .object({
    purpose: purposeSchema,
    entityId: z.uuid({ error: "Choose the record the file belongs to." }),
    mime: z.string().trim().toLowerCase().max(100),
    size: z.coerce
      .number()
      .int()
      .positive({ error: "This file is empty." })
      .max(1024 ** 3),
  })
  .strict();
export type UploadUrlInput = z.infer<typeof uploadUrlSchema>;

/** POST /api/v1/files: record an upload made to the URL from upload-url. */
export const registerFileSchema = z
  .object({
    purpose: purposeSchema,
    entityId: z.uuid({ error: "Choose the record the file belongs to." }),
    path: z.string().trim().min(1).max(1024),
    name: z.string().trim().max(255).optional(),
  })
  .strict();
export type RegisterFileInput = z.infer<typeof registerFileSchema>;

/** GET /api/v1/files?purpose=&entityId= */
export const listFilesQuerySchema = z.object({
  purpose: purposeSchema,
  entityId: z.uuid({ error: "Choose the record the files belong to." }),
});
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;

/** ?download=1 saves the file instead of showing it. */
export const fileLinkQuerySchema = z.object({ download: z.stringbool().optional() });
