/**
 * Supabase client for a Route Handler request (§19.1 auth):
 *   - `Authorization: Bearer <jwt>` (mobile, integrations) → stateless client with that token
 *   - otherwise the web session from cookies
 * Either way the client acts as that user and RLS applies.
 */
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createSupabaseServerClient } from "./server";

const BEARER = /^Bearer\s+(\S+)$/i;

/** The JWT from an `Authorization: Bearer …` header, or null. */
export function bearerToken(request: Request): string | null {
  return BEARER.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/**
 * The request's client plus the verified user id and email. Throws UNAUTHENTICATED when
 * there is no valid session (cookie) or token (Bearer). getClaims() verifies
 * the JWT signature, so the id can be trusted.
 */
export async function createAuthenticatedClient(
  request: Request,
): Promise<{ client: SupabaseClient<Database>; userId: string; email: string | null }> {
  const client = await createSupabaseClientForRequest(request);
  const token = bearerToken(request);
  const { data, error } = token
    ? await client.auth.getClaims(token)
    : await client.auth.getClaims();
  if (error || !data?.claims.sub)
    throw new AppError("UNAUTHENTICATED", { cause: error ?? undefined });
  const email = typeof data.claims.email === "string" ? data.claims.email : null;
  return { client, userId: data.claims.sub, email };
}

export async function createSupabaseClientForRequest(
  request: Request,
): Promise<SupabaseClient<Database>> {
  const token = bearerToken(request);
  if (!token) return createSupabaseServerClient();

  return createClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      // The caller owns the session; the server never stores or refreshes it.
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    },
  );
}
