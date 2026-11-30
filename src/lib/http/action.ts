/**
 * Wrapper for Server Actions, the counterpart of route() (§11.2 rule 2: web
 * actions and REST handlers call the same services).
 *
 *   export async function loginAction(values: unknown) {
 *     return runAction("auth.login", async () => {
 *       const input = signInSchema.parse(values);
 *       …
 *     });
 *   }
 *
 * Gives the action a request ID and request context for logging, turns thrown
 * errors into an ActionResult (5xx details hidden, reported to Sentry), and
 * lets redirect() / notFound() through to Next.js.
 */
import "server-only";

import * as Sentry from "@sentry/nextjs";
import { unstable_rethrow } from "next/navigation";

import { ERROR_CODES, toAppError, type ValidationIssue } from "@/lib/errors";
import { logger, runWithRequestContext } from "@/lib/logger";

import type { ActionResult } from "./action-result";

export async function runAction<T>(name: string, fn: () => Promise<T>): Promise<ActionResult<T>> {
  const requestId = crypto.randomUUID();

  return runWithRequestContext({ requestId, method: "ACTION", route: name }, async () => {
    const started = performance.now();
    try {
      const data = await fn();
      logger.info("action completed", { duration_ms: Math.round(performance.now() - started) });
      return { ok: true, data };
    } catch (error) {
      unstable_rethrow(error);
      const failure = toAppError(error);
      const fields = {
        duration_ms: Math.round(performance.now() - started),
        error_code: failure.code,
      };

      if (failure.isServerError) {
        const err = failure.cause ?? failure;
        logger.error("action failed", { ...fields, err });
        Sentry.captureException(err, { tags: { request_id: requestId, action: name } });
        return {
          ok: false,
          error: { code: failure.code, message: ERROR_CODES[failure.code].message, requestId },
        };
      }

      logger.info("action rejected", fields);
      const issues = failure.details?.issues as ValidationIssue[] | undefined;
      return {
        ok: false,
        error: {
          code: failure.code,
          message: failure.message,
          issues,
          details: failure.details,
          requestId,
        },
      };
    }
  });
}
