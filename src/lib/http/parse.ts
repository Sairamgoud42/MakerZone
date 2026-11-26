/**
 * Input parsing for route handlers. Each helper validates with a Zod schema and
 * throws VALIDATION_FAILED (422, with `details.issues`) on bad input, so handlers
 * only ever see typed, valid data.
 */
import type { z } from "zod";

import { AppError, validationError } from "@/lib/errors";

/** Parses and validates a JSON request body. */
export async function parseJson<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.infer<S>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new AppError("VALIDATION_FAILED", {
      message: "Send the request body as JSON (Content-Type: application/json).",
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch (cause) {
    throw new AppError("VALIDATION_FAILED", {
      message: "The request body is not valid JSON.",
      cause,
    });
  }
  return validate(schema, body);
}

/**
 * Parses and validates the query string. A repeated key (`?tag=a&tag=b`)
 * becomes an array; use `z.coerce` for numbers and booleans.
 */
export function parseQuery<S extends z.ZodType>(request: Request, schema: S): z.infer<S> {
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(request.url).searchParams) {
    const existing = query[key];
    if (existing === undefined) query[key] = value;
    else query[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return validate(schema, query);
}

/** Validates dynamic route params (`context.params` is a Promise in Next.js 15+). */
export async function parseParams<S extends z.ZodType>(
  params: Promise<unknown> | unknown,
  schema: S,
): Promise<z.infer<S>> {
  return validate(schema, await params);
}

function validate<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw validationError(result.error);
  return result.data;
}
