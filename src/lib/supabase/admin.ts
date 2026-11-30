/**
 * Supabase client with the secret (service_role) key. BYPASSES RLS.
 *
 * Server only (§11.2 rule 5). Use it only for what a user's client cannot do:
 * webhooks, cron, the worker, auth event logging, and admin auth calls such as
 * revoking a Bearer session. Always filter by tenant_id explicitly.
 */
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { publicEnv } from "@/lib/env/public";
import { serverEnv } from "@/lib/env/server";
import type { Database } from "@/types/database";

let adminClient: SupabaseClient<Database> | undefined;

export function getSupabaseAdminClient(): SupabaseClient<Database> {
  adminClient ??= createClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    serverEnv.SUPABASE_SECRET_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  return adminClient;
}
