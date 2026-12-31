/**
 * Storage adapter (§28: infrastructure adapters live in src/services). Signs
 * upload and download URLs, reads the first bytes of an object (MIME
 * sniffing), reads and writes whole objects (data exports) and removes them.
 *
 * Uses the service role: members can't write or read tenant files with their
 * own session (except branding images), so the server does it, and only after
 * a module has checked the permission and the path (prepare_file_upload, the
 * files table under RLS). Callers pass paths they have checked.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const TENANT_BUCKET = "tenant-files";

/** Data export ZIP files (Task 12.6): private, without policies. */
export const DATA_EXPORT_BUCKET = "data-exports";

/** Signed download links live this long (short, §21). */
export const DOWNLOAD_URL_SECONDS = 5 * 60;

const storageError = (what: string, cause: unknown) =>
  new AppError("INTERNAL", {
    cause: cause instanceof Error ? cause : new Error(`${what}: ${String(cause)}`),
  });

/** A one-time URL to PUT the file to (valid for 2 hours, the path only). */
export async function createSignedUploadUrl(
  bucket: string,
  path: string,
): Promise<{ url: string; token: string }> {
  const { data, error } = await getSupabaseAdminClient()
    .storage.from(bucket)
    .createSignedUploadUrl(path);
  if (error || !data) throw storageError("signed upload URL", error);
  return { url: data.signedUrl, token: data.token };
}

/** A short-lived URL to the object; `downloadName` makes browsers save it under that name. */
export async function createSignedDownloadUrl(
  bucket: string,
  path: string,
  {
    expiresIn = DOWNLOAD_URL_SECONDS,
    downloadName,
  }: { expiresIn?: number; downloadName?: string } = {},
): Promise<string> {
  const { data, error } = await getSupabaseAdminClient()
    .storage.from(bucket)
    .createSignedUrl(path, expiresIn, downloadName ? { download: downloadName } : undefined);
  if (error || !data) throw storageError("signed download URL", error);
  return data.signedUrl;
}

/** Up to `bytes` bytes from the start of a response body; the rest is not downloaded. */
export async function readStart(response: Response, bytes: number): Promise<Uint8Array> {
  const out = new Uint8Array(bytes);
  let length = 0;
  const reader = response.body?.getReader();
  if (!reader) return out.subarray(0, 0);
  try {
    while (length < bytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, bytes - length);
      out.set(take, length);
      length += take.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out.subarray(0, length);
}

/** The first bytes of an object, or null when there is no such object. */
export async function readObjectStart(
  bucket: string,
  path: string,
  bytes = 32,
): Promise<Uint8Array | null> {
  const { data, error } = await getSupabaseAdminClient()
    .storage.from(bucket)
    .createSignedUrl(path, 60);
  if (error || !data) return null;
  const response = await fetch(data.signedUrl, { headers: { range: `bytes=0-${bytes - 1}` } });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw storageError("reading an object", `${response.status}`);
  return readStart(response, bytes);
}

export async function removeObjects(bucket: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await getSupabaseAdminClient().storage.from(bucket).remove(paths);
  if (error) throw storageError("removing objects", error);
}

/** A whole object, or null when there is no such object. Other failures throw. */
export async function downloadObject(bucket: string, path: string): Promise<Uint8Array | null> {
  const { data, error } = await getSupabaseAdminClient()
    .storage.from(bucket)
    .createSignedUrl(path, 60);
  if (error || !data) return null;
  const response = await fetch(data.signedUrl);
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw storageError("downloading an object", `${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Writes the object, replacing one already at the path. */
export async function uploadObject(
  bucket: string,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  const { error } = await getSupabaseAdminClient()
    .storage.from(bucket)
    .upload(path, bytes, { contentType, upsert: true });
  if (error) throw storageError("uploading an object", error);
}
