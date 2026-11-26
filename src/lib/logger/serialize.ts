/**
 * Makes log fields safe to write: secrets redacted, errors expanded, cycles
 * and very deep objects cut. Pure functions (no Node APIs) so they are easy to test.
 */

export const REDACTED = "[REDACTED]";

/** Field names whose values are never logged. */
const SENSITIVE_KEY =
  /pass(word)?|secret|token|authorization|cookie|api[-_]?key|otp|cvv|card[-_]?number/i;

const MAX_DEPTH = 6;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

export interface SerializedError {
  name: string;
  message: string;
  code?: unknown;
  status?: unknown;
  details?: unknown;
  stack?: string;
  cause?: unknown;
}

function serializeError(error: Error, seen: WeakSet<object>, depth: number): SerializedError {
  const extra = error as Error & { code?: unknown; status?: unknown; details?: unknown };
  const out: SerializedError = { name: error.name, message: error.message };
  if (extra.code !== undefined) out.code = extra.code;
  if (extra.status !== undefined) out.status = extra.status;
  if (extra.details !== undefined) out.details = sanitize(extra.details, seen, depth + 1);
  if (error.stack) out.stack = error.stack;
  if (error.cause !== undefined) out.cause = sanitize(error.cause, seen, depth + 1);
  return out;
}

function sanitize(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || typeof value !== "object") {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  // `seen` holds only the ancestors of this value, so a shared (non-cyclic)
  // object referenced twice is still written out in full.
  if (seen.has(value)) return "[Circular]";
  if (depth > MAX_DEPTH) return "[Truncated]";
  seen.add(value);
  try {
    if (value instanceof Error) return serializeError(value, seen, depth);
    if (Array.isArray(value)) return value.map((item) => sanitize(item, seen, depth + 1));

    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = isSensitiveKey(key) ? REDACTED : sanitize(item, seen, depth + 1);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Returns a JSON-safe copy of `fields` with sensitive values redacted. */
export function sanitizeFields(fields: Record<string, unknown>): Record<string, unknown> {
  return sanitize(fields, new WeakSet(), 0) as Record<string, unknown>;
}
