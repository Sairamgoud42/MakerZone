/**
 * A file download from a Route Handler: Content-Disposition with an ASCII
 * file name, never cached (exports and reports hold business data).
 */
import "server-only";

export interface Download {
  fileName: string;
  contentType: string;
  body: Uint8Array | string;
}

export function downloadResponse(file: Download): Response {
  const name = file.fileName.replace(/[^A-Za-z0-9._-]+/g, "-") || "download";
  const body = typeof file.body === "string" ? file.body : new Uint8Array(file.body);
  return new Response(body, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
