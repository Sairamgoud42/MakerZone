import "server-only";

import { AppError } from "@/lib/errors";

/**
 * The request body as text, for webhooks (their signatures cover the exact
 * bytes). Refuses bodies over maxBytes, by Content-Length first.
 */
export async function readRawBody(request: Request, maxBytes: number): Promise<string> {
  const tooLarge = () =>
    new AppError("VALIDATION_FAILED", { message: "The webhook body is too large." });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  const body = await request.text();
  if (Buffer.byteLength(body) > maxBytes) throw tooLarge();
  return body;
}
