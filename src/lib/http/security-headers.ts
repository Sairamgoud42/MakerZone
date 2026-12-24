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
 * configured, Cloudflare Turnstile (the booking portal's CAPTCHA) and Razorpay
 * Checkout (paying for the subscription, and customers paying booking
 * deposits). React's escaping remains the first defence against XSS; tenants
 * can't add HTML.
 *
 * Each document keeps the headers it was loaded with through client-side
 * navigation, so these allowances are app-wide, not per page.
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
  /**
   * Razorpay Checkout can load (the subscription page, the booking portal's
   * deposits). Its script opens the payment form in a frame, reports to
   * Razorpay, and some payment methods (netbanking, card checks) continue in
   * a popup that must be able to report back, so popups keep their opener.
   */
  payments?: boolean;
}

/** Cloudflare Turnstile (the booking portal's CAPTCHA): its script and challenge frame. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/**
 * Razorpay Checkout. Razorpay doesn't publish a CSP list: these are where
 * checkout.js comes from, the payment frame, and the calls the script makes.
 * Check a test-mode payment with the browser console open after changing them.
 */
export const RAZORPAY_ORIGINS = {
  checkout: "https://checkout.razorpay.com",
  api: "https://api.razorpay.com",
  events: "https://lumberjack.razorpay.com",
} as const;

export interface Header {
  key: string;
  value: string;
}

export function contentSecurityPolicy(options: SecurityHeaderOptions): string {
  const supabase = new URL(options.supabaseUrl).origin;
  const realtime = supabase.replace(/^http/, "ws");
  // A DSN carries its key as user info; the origin is where events are sent.
  const sentry = options.sentryDsn ? new URL(options.sentryDsn).origin : undefined;
  const frames = [
    ...(options.captcha ? [TURNSTILE_ORIGIN] : []),
    ...(options.payments ? [RAZORPAY_ORIGINS.api, RAZORPAY_ORIGINS.checkout] : []),
  ];

  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    [
      "script-src",
      "'self'",
      "'unsafe-inline'",
      ...(options.development ? ["'unsafe-eval'"] : []),
      ...(options.captcha ? [TURNSTILE_ORIGIN] : []),
      ...(options.payments ? [RAZORPAY_ORIGINS.checkout] : []),
    ],
    ...(frames.length > 0 ? [["frame-src", ...frames] as [string, ...string[]]] : []),
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:", supabase],
    ["font-src", "'self'", "data:"],
    [
      "connect-src",
      "'self'",
      supabase,
      realtime,
      ...(sentry ? [sentry] : []),
      ...(options.payments ? [RAZORPAY_ORIGINS.api, RAZORPAY_ORIGINS.events] : []),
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
    {
      key: "Cross-Origin-Opener-Policy",
      value: options.payments ? "same-origin-allow-popups" : "same-origin",
    },
  ];
}
