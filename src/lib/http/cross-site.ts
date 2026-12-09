/**
 * Cross-site request refusal for the API (requirements §26.1, CSRF).
 *
 * The session cookie is SameSite=Lax, which keeps other sites' forms out, but
 * not pages on the same site: every business's <slug>.<platform> site shares
 * the platform's registrable domain. And a "simple" request (a form, text/plain,
 * multipart) needs no CORS preflight. So a request that changes something
 * must come from the origin it is sent to. Browsers say where a request comes
 * from (Sec-Fetch-Site, Origin); clients that send neither (scripts and apps
 * with a Bearer token) are not a browser carrying someone's cookies, so they
 * pass.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Whether a browser sent this state-changing request from another origin. */
export function isCrossSiteRequest(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return false;

  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return true;

  const origin = request.headers.get("origin");
  if (origin === null) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return true; // "null" (sandboxed frames, file:) or not a URL
  }
  // The host it was sent to (behind a proxy, the first forwarded host too).
  const hosts = [request.headers.get("host"), request.headers.get("x-forwarded-host")]
    .map((h) => h?.split(",")[0]?.trim().toLowerCase())
    .filter(Boolean);
  return !hosts.includes(originHost);
}
