/**
 * Browser-side client for our REST API (`/api/v1/...`). Throws `ApiError` with
 * the standard error code (§19.1) so UI code switches on `error.code`, e.g. to
 * show an upgrade card for MODULE_NOT_ENTITLED.
 *
 *   useQuery({ queryKey: ["customers"], queryFn: () => apiFetch<Customer[]>("/api/v1/customers") });
 */
import { isErrorCode, type ErrorBody, type ErrorCode } from "@/lib/errors";

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;

  constructor(
    status: number,
    body: Partial<ErrorBody["error"]> & { code: ErrorCode; message: string },
  ) {
    super(body.message);
    this.name = "ApiError";
    this.status = status;
    this.code = body.code;
    this.details = body.details;
    this.requestId = body.requestId;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export interface ApiFetchInit extends Omit<RequestInit, "body"> {
  /** Sent as a JSON body with `Content-Type: application/json`. */
  json?: unknown;
  body?: BodyInit;
}

async function toApiError(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as Partial<ErrorBody> | null;
  const error = body?.error;
  if (error && isErrorCode(error.code) && typeof error.message === "string") {
    return new ApiError(response.status, error as ErrorBody["error"]);
  }
  // Not our error format (e.g. a platform 404/502 page).
  return new ApiError(response.status, {
    code: response.status === 404 ? "NOT_FOUND" : "INTERNAL",
    message: response.statusText || "Request failed",
    requestId: response.headers.get("x-request-id") ?? undefined,
  });
}

/** Fetches JSON from our API. Resolves to `undefined` for 204 responses. */
export async function apiFetch<T>(input: string | URL, init: ApiFetchInit = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const requestHeaders = new Headers(headers);
  requestHeaders.set("accept", "application/json");
  if (json !== undefined) requestHeaders.set("content-type", "application/json");

  const response = await fetch(input, {
    credentials: "same-origin",
    ...rest,
    headers: requestHeaders,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });

  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
