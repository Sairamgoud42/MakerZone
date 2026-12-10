/**
 * Options for the Supabase session cookies, shared by the browser, server and
 * proxy clients so every write of the cookie carries the same attributes.
 *
 * @supabase/ssr sets SameSite=Lax but not Secure, and not HttpOnly (its browser
 * client reads the session). Secure is added on Vercel (Production and
 * Preview), which serves HTTPS only; locally the app runs on plain http.
 * See docs/security-checklist.md, Secure sessions.
 */
import type { CookieOptionsWithName } from "@supabase/ssr";

import { publicEnv } from "@/lib/env/public";

type VercelEnv = typeof publicEnv.NEXT_PUBLIC_VERCEL_ENV;

export function sessionCookieOptions(
  vercelEnv: VercelEnv = publicEnv.NEXT_PUBLIC_VERCEL_ENV,
): CookieOptionsWithName {
  return { secure: vercelEnv === "production" || vercelEnv === "preview" };
}
