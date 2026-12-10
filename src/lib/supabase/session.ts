/**
 * Session refresh for the proxy (src/proxy.ts), following @supabase/ssr.
 *
 * Server Components cannot write cookies, so an expired access token is
 * refreshed here, once per request, before rendering. New cookies go both
 * onto the forwarded request (so this render sees them) and onto the response
 * (so the browser stores them), with the no-store headers Supabase asks for.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { publicEnv } from "@/lib/env/public";
import type { Database } from "@/types/database";

import { sessionCookieOptions } from "./cookies";

export async function refreshSession(
  request: NextRequest,
  requestHeaders: Headers,
  /** Serve this URL instead (the proxy's host rewrites, e.g. admin. → /super-admin). */
  rewriteTo?: URL,
): Promise<NextResponse> {
  const pass = () =>
    rewriteTo
      ? NextResponse.rewrite(rewriteTo, { request: { headers: requestHeaders } })
      : NextResponse.next({ request: { headers: requestHeaders } });
  let response = pass();

  const supabase = createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookieOptions: sessionCookieOptions(),
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          requestHeaders.set("cookie", request.cookies.toString());
          response = pass();
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          // Responses that set auth cookies must never be cached (one user's session for another).
          for (const [key, value] of Object.entries(headers ?? {}))
            response.headers.set(key, value);
        },
      },
    },
  );

  try {
    // Verifies the access token and refreshes it when expired. Keep nothing
    // between createServerClient and this call (Supabase guidance).
    await supabase.auth.getClaims();
  } catch {
    // Auth unreachable: continue without a refreshed session; pages treat the
    // user as signed out and the next request tries again.
  }
  return response;
}
