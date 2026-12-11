/**
 * Wrapper for every Route Handler (requirements §11.2: handlers stay thin).
 *
 *   export const POST = route(async (request) => {
 *     const input = await parseJson(request, createCustomerSchema);
 *     return Response.json(await customers.create(input), { status: 201 });
 *   });
 *
 * It gives each request an ID, makes the ID and request context available to
 * the logger, turns thrown errors into the standard error response, and writes
 * one log line per request. The handler may return a Response, plain data
 * (sent as JSON with status 200) or nothing (204).
 */
import "server-only";

import { unstable_rethrow } from "next/navigation";

import { AppError, ERROR_CODES, toAppError, type ErrorBody } from "@/lib/errors";
import { logger, runWithRequestContext } from "@/lib/logger";

import { isCrossSiteRequest } from "./cross-site";
import { REQUEST_ID_HEADER, resolveRequestId } from "./request-id";

export type { ErrorBody };

export interface RouteOptions {
  /**
   * Name used as `route` in logs, e.g. "/api/v1/customers/[id]". Defaults to the
   * request path (which includes IDs, so set it on routes with dynamic segments).
   */
  name?: string;
  /** Log successful requests at debug instead of info (health checks, polling). */
  quiet?: boolean;
}

type Handler<Context> = (request: Request, context: Context) => unknown;

export function errorResponse(error: AppError, requestId: string): Response {
  // Unexpected (5xx) errors never reveal their message or details.
  const body: ErrorBody = {
    error: error.isServerError
      ? { code: error.code, message: ERROR_CODES[error.code].message, requestId }
      : { code: error.code, message: error.message, details: error.details, requestId },
  };
  // Rate limited: when to try again, for clients that read the header.
  const retryAfter = error.code === "RATE_LIMITED" ? error.details?.retryAfterSeconds : undefined;
  return Response.json(body, {
    status: error.status,
    ...(typeof retryAfter === "number" ? { headers: { "retry-after": String(retryAfter) } } : {}),
  });
}

function toResponse(result: unknown): Response {
  if (result instanceof Response) return result;
  if (result === undefined) return new Response(null, { status: 204 });
  return Response.json(result);
}

function withRequestId(response: Response, requestId: string): Response {
  try {
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  } catch {
    // Some responses (e.g. Response.redirect) have immutable headers.
    const copy = new Response(response.body, response);
    copy.headers.set(REQUEST_ID_HEADER, requestId);
    return copy;
  }
}

export function route<Context = unknown>(handler: Handler<Context>, options: RouteOptions = {}) {
  return async function handle(request: Request, context: Context): Promise<Response> {
    // Reading the request makes the route dynamic (never prerendered), as an API must be.
    const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
    const routeName = options.name ?? new URL(request.url).pathname;

    return runWithRequestContext(
      { requestId, method: request.method, route: routeName },
      async () => {
        const started = performance.now();
        let response: Response;
        let failure: AppError | undefined;

        try {
          // CSRF (§26.1): a browser's state-changing request must come from this origin.
          if (isCrossSiteRequest(request)) {
            throw new AppError("FORBIDDEN", {
              message: "Requests that change something must come from this site.",
            });
          }
          response = toResponse(await handler(request, context));
        } catch (error) {
          // notFound(), redirect() and other Next.js control flow must reach Next.js.
          unstable_rethrow(error);
          failure = toAppError(error);
          response = errorResponse(failure, requestId);
        }

        response = withRequestId(response, requestId);
        const fields = {
          status: response.status,
          duration_ms: Math.round(performance.now() - started),
        };

        if (failure?.isServerError) {
          // Error lines go to Sentry too, tagged with the request ID and route.
          const err = failure.cause ?? failure;
          logger.error("request failed", { ...fields, error_code: failure.code, err });
        } else if (failure) {
          logger.info("request rejected", { ...fields, error_code: failure.code });
        } else if (options.quiet) {
          logger.debug("request completed", fields);
        } else {
          logger.info("request completed", fields);
        }
        return response;
      },
    );
  };
}
