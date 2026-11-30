/**
 * What a Server Action returns to the browser. Client-safe types only;
 * produced by runAction() (./action.ts).
 */
import type { ErrorCode, ValidationIssue } from "@/lib/errors";

export type ActionError = {
  code: ErrorCode;
  message: string;
  /** Field problems for forms (VALIDATION_FAILED). */
  issues?: ValidationIssue[];
  details?: Record<string, unknown>;
  requestId: string;
};

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: ActionError };
