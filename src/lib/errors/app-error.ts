import { z } from "zod";

import { ERROR_CODES, type ErrorCode } from "./codes";

/** The body of every API error response (§19.1). Shared by the server and API clients. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}

export interface AppErrorOptions {
  /** Shown to the user for 4xx codes. Defaults to the code's standard message. */
  message?: string;
  /** Structured, client-safe extra data (e.g. validation issues, the limit hit). */
  details?: Record<string, unknown>;
  /** The underlying error. Logged, never sent to the client. */
  cause?: unknown;
}

/**
 * The one error type services throw for expected failures.
 *
 *   throw new AppError("QUOTA_EXCEEDED", { details: { metric: "customers", limit: 500 } });
 *
 * Route handlers and Server Actions turn it into the standard error response.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? ERROR_CODES[code].message, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_CODES[code].status;
    this.details = options.details;
  }

  /** 5xx errors are unexpected: their message and details stay in the logs. */
  get isServerError(): boolean {
    return this.status >= 500;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export interface ValidationIssue {
  /** Dotted path of the field, e.g. `items.0.quantity`. Empty for the whole input. */
  path: string;
  message: string;
}

export function validationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

/** VALIDATION_FAILED with `details.issues`, from a Zod error. */
export function validationError(error: z.ZodError, message?: string): AppError {
  return new AppError("VALIDATION_FAILED", {
    message,
    details: { issues: validationIssues(error) },
    cause: error,
  });
}

/** Turns anything thrown into an AppError. Unknown errors become INTERNAL. */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof z.ZodError) return validationError(error);
  return new AppError("INTERNAL", { cause: error });
}
