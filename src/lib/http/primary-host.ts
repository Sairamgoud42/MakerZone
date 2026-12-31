/**
 * A business's site lives at one main address (Task 12.4): with a working
 * custom domain made the main one, page visits to its other addresses (the
 * free <slug>.<platform>, other custom domains) are sent there.
 *
 * Only GET and HEAD page requests: API calls, form posts and webhooks are
 * served where they arrive. 301, but browsers keep it for an hour only
 * (private, max-age=3600), so a domain that stops being the main one, or is
 * removed, isn't held in their caches.
 */
export interface PrimaryHostRequest {
  method: string;
  /** As the visitor asked for it: protocol "https:", hostname without the port. */
  protocol: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
}

export const PRIMARY_REDIRECT_CACHE = "private, max-age=3600";

/** Where to send the visitor, or null to serve the request here. */
export function primaryHostRedirect(
  request: PrimaryHostRequest,
  primaryHostname: string | null,
): string | null {
  if (!primaryHostname || request.hostname === primaryHostname) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (request.pathname === "/api" || request.pathname.startsWith("/api/")) return null;
  const port = request.port ? `:${request.port}` : "";
  return `${request.protocol}//${primaryHostname}${port}${request.pathname}${request.search}`;
}
