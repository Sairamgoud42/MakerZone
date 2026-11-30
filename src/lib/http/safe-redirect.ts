/**
 * Open-redirect protection for `?next=` style parameters. Client-safe.
 *
 * Accepts only paths on our own origin. `//evil.com`, `/\evil.com`,
 * `https://evil.com` and `javascript:` all resolve to another origin (or
 * scheme) and fall back.
 */
const BASE = "http://local.invalid";

export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/")) return fallback;
  try {
    const url = new URL(next, BASE);
    if (url.origin !== BASE) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
