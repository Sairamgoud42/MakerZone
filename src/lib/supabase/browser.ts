/**
 * Supabase client for Client Components (same cookie session as the server).
 * Prefer Server Actions / API routes for writes; use this for realtime and
 * client-side reads where it helps.
 */
import { createBrowserClient } from "@supabase/ssr";

import { publicEnv } from "@/lib/env/public";
import type { Database } from "@/types/database";

import { sessionCookieOptions } from "./cookies";

export function createSupabaseBrowserClient() {
  return createBrowserClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { cookieOptions: sessionCookieOptions() },
  );
}
