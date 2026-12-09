/**
 * Supabase client for Server Components, Server Actions and Route Handlers,
 * acting as the signed-in user (session from cookies). RLS applies.
 *
 * Create one per request; never share it between requests.
 */
import "server-only";

import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";

import { publicEnv } from "@/lib/env/public";
import type { Database } from "@/types/database";

import { sessionCookieOptions } from "./cookies";

export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  // With partialPrefetching, cookies() resolve while the App Shell prerenders,
  // so they no longer defer the render. auth-js compares the token's expiry
  // with Date.now(), which Cache Components rejects during a prerender
  // ("blocking-prerender-current-time"). io() keeps every auth call out of
  // prerenders; during a request, action or route handler it resolves at once.
  await io();

  return createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookieOptions: sessionCookieOptions(),
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Server Components cannot set cookies. The session is refreshed by
            // the proxy (Task 3.2); Actions and Route Handlers can set them.
          }
        },
      },
    },
  );
}

export type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;
