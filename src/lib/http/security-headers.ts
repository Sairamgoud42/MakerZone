/**
 * Security headers (requirements §26.1: XSS, clickjacking, MIME sniffing,
 * transport). Plain module (no Next.js imports) so next.config.ts and tests
 * can use it.
 *
 * The Content-Security-Policy allows inline scripts and styles: Next.js
 * inlines its bootstrap and the page data, and a nonce would make every page
 * render per request (no Partial Prerendering, which this app uses; see the
 * Next.js CSP guide). Everything else is locked to the app itself and the
 * services it talks to: Supabase (API, Storage, Realtime), Sentry and, when
 * the booking portal's CAPTCHA is configured, Cloudflare Turnstile. React's
 * escaping remains the first defence against XSS; tenants can't add HTML.
 */

export interface SecurityHeaderOptions {
  /** NEXT_PUBLIC_SUPABASE_URL: API, Storage images, uploads and Realtime. */
  supabaseUrl: string;
  /** NEXT_PUBLIC_SENTRY_DSN, when error reports go to Sentry. */
  sentryDsn?: string;
  /** `next dev`: React needs eval for its error overlay, and HMR a websocket. */
  development: boolean;
  /** Served over https only (Vercel): add HSTS and upgrade stray http requests. */
  secure: boolean;
  /**
   * NEXT_PUBLIC_TURNSTILE_SITE_KEY is set: the booking portal loads Cloudflare
   * Turnstile's script, which shows its challenge in a frame from the same origin.
   */
  captcha?: boolean;
}

/** Cloudflare Turnstile (the booking portal's CAPTCHA): its script and challenge frame. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

export interface Header {
  key: string;
  value: string;
}

export function contentSecurityPolicy(options: SecurityHeaderOptions): string {
  const supabase = new URL(options.supabaseUrl).origin;
  const realtime = supabase.replace(/^http/, "ws");
  // A DSN carries its key as user info; the origin is where events are sent.
  const sentry = options.sentryDsn ? new URL(options.sentryDsn).origin : undefined;

  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    [
      "script-src",
      "'self'",
      "'unsafe-inline'",
      ...(options.development ? ["'unsafe-eval'"] : []),
      ...(options.captcha ? [TURNSTILE_ORIGIN] : []),
    ],
    ...(options.captcha ? [["frame-src", TURNSTILE_ORIGIN] as [string, string]] : []),
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:", supabase],
    ["font-src", "'self'", "data:"],
    [
      "connect-src",
      "'self'",
      supabase,
      realtime,
      ...(sentry ? [sentry] : []),
      ...(options.development ? ["ws:"] : []),
    ],
    ["worker-src", "'self'", "blob:"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
    ...(options.secure ? [["upgrade-insecure-requests"] as [string]] : []),
  ];
  return directives.map((d) => d.join(" ")).join("; ");
}

/** For every response, API included. */
export function baseSecurityHeaders(options: SecurityHeaderOptions): Header[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    },
    ...(options.secure
      ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
      : []),
  ];
}

/**
 * For pages (not API responses: an inline PDF must stay viewable in the
 * browser's PDF viewer, which `object-src 'none'` would block).
 */
export function pageSecurityHeaders(options: SecurityHeaderOptions): Header[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
