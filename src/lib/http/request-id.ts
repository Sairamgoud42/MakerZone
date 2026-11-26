export const REQUEST_ID_HEADER = "x-request-id";

// Accept an incoming ID (from the proxy, a client or an upstream service) only
// if it is short and plain, so it cannot inject anything into logs or headers.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/** Reuses a well-formed incoming request ID, otherwise creates a new one. */
export function resolveRequestId(incoming: string | null | undefined): string {
  return incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
}
