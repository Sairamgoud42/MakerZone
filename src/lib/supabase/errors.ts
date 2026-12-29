/**
 * Maps database / PostgREST errors (supabase.rpc / .from) to our error model.
 *
 *   throw toAppErrorFromDatabase(error, {
 *     fields: { tenants_slug_key: { path: "slug", message: "This address is already taken." } },
 *     codes: { MZ001: (e) => new AppError("FORBIDDEN", { message: e.message }) },
 *   });
 *
 * Constraint violations land on the form field named in `fields`, so forms
 * can show them next to the input.
 */
import { AppError, type ErrorCode } from "@/lib/errors";

export interface DatabaseError {
  code: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

export interface DatabaseErrorOptions {
  /** constraint name → the field it belongs to (and a friendlier message). */
  fields?: Record<string, { path: string; message: string }>;
  /** SQLSTATE → custom error (for codes a function raises on purpose, e.g. MZ001). */
  codes?: Record<string, (error: DatabaseError) => AppError>;
}

const BY_SQLSTATE: Record<string, ErrorCode> = {
  "28000": "UNAUTHENTICATED", // invalid_authorization_specification (not signed in)
  PGRST301: "UNAUTHENTICATED", // JWT expired / invalid
  PGRST302: "UNAUTHENTICATED",
  "42501": "FORBIDDEN", // insufficient_privilege / RLS
  "23505": "CONFLICT", // unique_violation
  "23P01": "CONFLICT", // exclusion_violation
  "23514": "VALIDATION_FAILED", // check_violation
  "23502": "VALIDATION_FAILED", // not_null_violation
  "23503": "VALIDATION_FAILED", // foreign_key_violation (unknown reference)
  "22P02": "VALIDATION_FAILED", // invalid_text_representation (bad uuid, …)
  "22001": "VALIDATION_FAILED", // string_data_right_truncation
  P0002: "NOT_FOUND", // no_data_found
  // A member with an authenticator whose session hasn't passed it yet (Task 11.9).
  MZ030: "MFA_REQUIRED",
};

/** The constraint named in a Postgres error message, if any. */
export function violatedConstraint(error: DatabaseError): string | undefined {
  return (
    /constraint "([^"]+)"/.exec(error.message)?.[1] ??
    /constraint "([^"]+)"/.exec(error.details ?? "")?.[1]
  );
}

export function toAppErrorFromDatabase(
  error: DatabaseError,
  options: DatabaseErrorOptions = {},
): AppError {
  const custom = options.codes?.[error.code];
  if (custom) return custom(error);

  const code = BY_SQLSTATE[error.code];
  if (!code) return new AppError("INTERNAL", { cause: error });

  const constraint = violatedConstraint(error);
  const field = constraint ? options.fields?.[constraint] : undefined;
  if (field) {
    return new AppError(code, {
      ...(code === "CONFLICT" ? { message: field.message } : {}),
      details: { issues: [field], constraint },
      cause: error,
    });
  }
  return new AppError(code, { cause: error });
}
