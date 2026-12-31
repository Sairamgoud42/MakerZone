/**
 * Environment variable schemas.
 *
 * Plain module (no `server-only`, no Next.js imports) so it can be used by
 * `next.config.ts`, the runtime env modules and tests alike.
 *
 * Adding a variable:
 *   1. add it to `publicEnvSchema` (browser-visible, must start with NEXT_PUBLIC_)
 *      or `serverEnvSchema` (secret, server only)
 *   2. map it in `public.ts` / `server.ts`
 *   3. document it in `.env.example`
 */
import { z } from "zod";

const required = (name: string) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .min(1, { error: `${name} is required` });

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Optional enum: unset or blank → `fallback`. */
const optionalEnum = <const T extends readonly [string, ...string[]]>(
  name: string,
  values: T,
  fallback: T[number],
) =>
  z.preprocess(
    blankToUndefined,
    z
      .enum(values, { error: `${name} must be one of: ${values.join(", ")}` })
      .default(fallback as never),
  );

/** Optional string: unset or blank → undefined. */
const optionalString = <S extends z.ZodType>(schema: S) =>
  z.preprocess(blankToUndefined, schema.optional());

/** Variables inlined into the browser bundle. Never put secrets here. */
export const publicEnvSchema = z.object({
  // Set by Vercel ("Automatically expose System Environment Variables"). Unset locally and in CI.
  NEXT_PUBLIC_VERCEL_ENV: optionalEnum(
    "NEXT_PUBLIC_VERCEL_ENV",
    ["production", "preview", "development", "local"],
    "local",
  ),
  NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: optionalString(z.string()),
  // Public origin of the app (no trailing slash). Used for links in auth emails;
  // must also be in Supabase Auth → URL Configuration (Site URL / Redirect URLs).
  NEXT_PUBLIC_APP_URL: z.preprocess(
    blankToUndefined,
    z
      .url({ protocol: /^https?$/, error: "NEXT_PUBLIC_APP_URL must be an http(s) URL" })
      .refine((v) => !v.endsWith("/"), { error: "NEXT_PUBLIC_APP_URL must not end with /" })
      .default("http://localhost:3000"),
  ),
  // Platform domain (§18.1): businesses get <slug>.<domain>; the workspace is
  // app.<domain>. "localhost" in development (glow.localhost:3000 works in browsers).
  NEXT_PUBLIC_PLATFORM_DOMAIN: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z
      .string()
      .regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, {
        error: "NEXT_PUBLIC_PLATFORM_DOMAIN must be a domain name, e.g. makerzone.in",
      })
      .default("localhost"),
  ),
  // Sentry is off when unset. A DSN is public by design (it only allows sending events).
  NEXT_PUBLIC_SENTRY_DSN: optionalString(
    z.url({ protocol: /^https$/, error: "NEXT_PUBLIC_SENTRY_DSN must be an https URL" }),
  ),
  // Cloudflare Turnstile site key: the booking portal shows its CAPTCHA with it (the server checks
  // it with TURNSTILE_SECRET_KEY). Unset: no CAPTCHA. Public by design.
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: optionalString(
    z.string().min(10, { error: "NEXT_PUBLIC_TURNSTILE_SITE_KEY looks too short" }),
  ),
  // https://<ref>.supabase.co in cloud projects; http://127.0.0.1:54321 for the CI local stack.
  NEXT_PUBLIC_SUPABASE_URL: required("NEXT_PUBLIC_SUPABASE_URL").pipe(
    z.url({
      protocol: /^https?$/,
      error: "NEXT_PUBLIC_SUPABASE_URL must be an http(s) URL",
    }),
  ),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY").startsWith(
    "sb_publishable_",
    {
      error: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a publishable key (sb_publishable_…)",
    },
  ),
});

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

/** Server-only values (secrets and runtime settings). Read through `@/lib/env/server` only. */
export const serverEnvSchema = z.object({
  // Bypasses RLS. Used only by the admin client (src/lib/supabase/admin.ts).
  SUPABASE_SECRET_KEY: required("SUPABASE_SECRET_KEY").startsWith("sb_secret_", {
    error: "SUPABASE_SECRET_KEY must be a secret key (sb_secret_…)",
  }),
  // Set by Next.js: development for `next dev`, production otherwise, test under test runners.
  NODE_ENV: optionalEnum("NODE_ENV", ["development", "production", "test"], "development"),
  // Lowest level written by the logger.
  LOG_LEVEL: optionalEnum("LOG_LEVEL", LOG_LEVELS, "info"),
  // Transactional email (Resend). Without a key, emails are logged in development
  // and fail elsewhere. EMAIL_FROM must use a domain verified in Resend.
  RESEND_API_KEY: optionalString(
    z.string().startsWith("re_", { error: "RESEND_API_KEY must start with re_" }),
  ),
  EMAIL_FROM: optionalString(z.string().min(3)),
  // Shared secret for scheduled jobs (Vercel Cron sends it as a Bearer token).
  CRON_SECRET: optionalString(
    z.string().min(16, { error: "CRON_SECRET must be at least 16 characters" }),
  ),
  // Cloudflare Turnstile secret: the booking portal checks its CAPTCHA with it. Unset: no check
  // (local development, CI). Cloudflare's test secrets (1x…AA passes, 2x…AA fails) work too.
  TURNSTILE_SECRET_KEY: optionalString(
    z.string().min(20, { error: "TURNSTILE_SECRET_KEY looks too short" }),
  ),
  // Razorpay (platform subscriptions, §16.3): the API key pair, set together
  // (Dashboard → Account & Settings → API Keys; rzp_test_… keys for test mode).
  // Unset: no self-service billing (plans are assigned by Super Admin).
  RAZORPAY_KEY_ID: optionalString(
    z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, {
      error: "RAZORPAY_KEY_ID must be a Razorpay key id (rzp_test_… or rzp_live_…)",
    }),
  ),
  RAZORPAY_KEY_SECRET: optionalString(
    z.string().min(16, { error: "RAZORPAY_KEY_SECRET looks too short" }),
  ),
  // The secret of the webhook (Dashboard → Webhooks) that calls /api/webhooks/razorpay.
  // Unset: that endpoint answers 404.
  RAZORPAY_WEBHOOK_SECRET: optionalString(
    z.string().min(8, { error: "RAZORPAY_WEBHOOK_SECRET looks too short" }),
  ),
  // SMS through MSG91 (Dashboard → Authkey). Templates are registered on DLT and MSG91 first.
  // Unset: SMS are logged in development and fail elsewhere.
  MSG91_AUTH_KEY: optionalString(z.string().min(10, { error: "MSG91_AUTH_KEY looks too short" })),
  // WhatsApp through Meta's Cloud API (Meta app → WhatsApp → API Setup): a system user's
  // access token and the sending number's id, set together. Unset: like SMS.
  WHATSAPP_ACCESS_TOKEN: optionalString(
    z.string().min(20, { error: "WHATSAPP_ACCESS_TOKEN looks too short" }),
  ),
  WHATSAPP_PHONE_NUMBER_ID: optionalString(
    z.string().regex(/^[0-9]{5,20}$/, {
      error: "WHATSAPP_PHONE_NUMBER_ID must be the number's id (digits), not the phone number",
    }),
  ),
  // Delivery reports (Task 10.4). Each unset: that webhook answers 404.
  // Resend → Webhooks → the endpoint's signing secret, for /api/webhooks/resend.
  RESEND_WEBHOOK_SECRET: optionalString(
    z.string().regex(/^whsec_[A-Za-z0-9+/]+={0,2}$/, {
      error: "RESEND_WEBHOOK_SECRET must be the endpoint's signing secret (whsec_…)",
    }),
  ),
  // A long random token you put in the delivery-report URL given to MSG91
  // (/api/webhooks/sms?token=…).
  MSG91_WEBHOOK_TOKEN: optionalString(
    z.string().regex(/^[A-Za-z0-9_-]{24,128}$/, {
      error: "MSG91_WEBHOOK_TOKEN must be 24–128 letters, digits, _ or -",
    }),
  ),
  // Meta app → App settings → Basic → App secret (signs /api/webhooks/whatsapp),
  // and the verify token you type in when subscribing that URL. Set together.
  WHATSAPP_APP_SECRET: optionalString(
    z.string().min(16, { error: "WHATSAPP_APP_SECRET looks too short" }),
  ),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: optionalString(
    z.string().min(16, { error: "WHATSAPP_WEBHOOK_VERIFY_TOKEN must be at least 16 characters" }),
  ),
  // Custom domains (Task 12.4) are attached to this Vercel project through the Vercel API: a
  // token (Account → Tokens) that can manage the project's domains, the project's id (Project →
  // Settings → General) and, for a team's project, the team's id. Token and project set together.
  // Unset: domains are verified but not attached (in development they work without it).
  DOMAINS_VERCEL_TOKEN: optionalString(
    z.string().min(20, { error: "DOMAINS_VERCEL_TOKEN looks too short" }),
  ),
  DOMAINS_VERCEL_PROJECT_ID: optionalString(
    z.string().regex(/^prj_[A-Za-z0-9]+$/, {
      error: "DOMAINS_VERCEL_PROJECT_ID must be the project's id (prj_…)",
    }),
  ),
  DOMAINS_VERCEL_TEAM_ID: optionalString(
    z.string().regex(/^team_[A-Za-z0-9]+$/, {
      error: "DOMAINS_VERCEL_TEAM_ID must be the team's id (team_…)",
    }),
  ),
  // Branded auth emails (Task 12.5): the Send Email Hook's secret (Supabase → Authentication →
  // Hooks → Send Email → HTTPS, <app>/api/hooks/auth/send-email), "v1,whsec_…". Several,
  // separated by "|", while it is rotated. Unset: the hook answers 404 (Supabase sends its own).
  SUPABASE_AUTH_EMAIL_HOOK_SECRET: optionalString(
    z.string().regex(/^v1,whsec_[A-Za-z0-9+/]+={0,2}(?:\|v1,whsec_[A-Za-z0-9+/]+={0,2})*$/, {
      error: "SUPABASE_AUTH_EMAIL_HOOK_SECRET must be the hook's secret (v1,whsec_…)",
    }),
  ),
  // Set by Vercel: this deployment's hosts (*.vercel.app). Served as the workspace.
  VERCEL_URL: optionalString(z.string()),
  VERCEL_BRANCH_URL: optionalString(z.string()),
  VERCEL_PROJECT_PRODUCTION_URL: optionalString(z.string()),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Names that look like secrets must never be exposed with NEXT_PUBLIC_. */
const SECRET_NAME = /SECRET|SERVICE_ROLE|PRIVATE|PASSWORD/i;

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

/** Parses `source` with `schema`, throwing one readable error listing every problem. */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
  label: string,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.message}`);
    throw new EnvError(
      [
        `Invalid ${label ? `${label} ` : ""}environment variables:`,
        ...problems,
        "Copy .env.example to .env.local and fill in the values.",
      ].join("\n"),
    );
  }
  return result.data;
}

/**
 * Validates the whole environment at startup (`next dev` / `next build`).
 * Called from next.config.ts so a bad config fails before any page renders.
 */
export function validateEnv(source: Record<string, string | undefined>): void {
  const leaked = Object.keys(source).filter(
    (name) => name.startsWith("NEXT_PUBLIC_") && SECRET_NAME.test(name),
  );
  if (leaked.length > 0) {
    throw new EnvError(
      `These look like secrets but would be sent to the browser: ${leaked.join(", ")}. ` +
        "Remove the NEXT_PUBLIC_ prefix.",
    );
  }
  // One combined parse so every problem is reported at once.
  const env = parseEnv(publicEnvSchema.extend(serverEnvSchema.shape), source, "");
  if (Boolean(env.RAZORPAY_KEY_ID) !== Boolean(env.RAZORPAY_KEY_SECRET)) {
    throw new EnvError(
      "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET together (the key id and its secret).",
    );
  }
  if (Boolean(env.WHATSAPP_ACCESS_TOKEN) !== Boolean(env.WHATSAPP_PHONE_NUMBER_ID)) {
    throw new EnvError(
      "Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID together (the token and the number it sends from).",
    );
  }
  if (Boolean(env.DOMAINS_VERCEL_TOKEN) !== Boolean(env.DOMAINS_VERCEL_PROJECT_ID)) {
    throw new EnvError(
      "Set DOMAINS_VERCEL_TOKEN and DOMAINS_VERCEL_PROJECT_ID together (the token and the project custom domains go to).",
    );
  }
  if (Boolean(env.WHATSAPP_APP_SECRET) !== Boolean(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN)) {
    throw new EnvError(
      "Set WHATSAPP_APP_SECRET and WHATSAPP_WEBHOOK_VERIFY_TOKEN together (Meta's webhook needs both).",
    );
  }
}
