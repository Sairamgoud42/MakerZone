/** The signed-in user's own profile (public.profiles, RLS: self only). */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

export interface Profile {
  fullName: string | null;
  phone: string | null;
  locale: string | null;
  timezone: string | null;
}

/** A user without a profile row yet gets empty fields. */
export async function getProfile(
  client: SupabaseClient<Database>,
  userId: string,
): Promise<Profile> {
  const { data, error } = await client
    .from("profiles")
    .select("full_name, phone, locale, timezone")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw toAppErrorFromDatabase(error);
  return {
    fullName: data?.full_name ?? null,
    phone: data?.phone ?? null,
    locale: data?.locale ?? null,
    timezone: data?.timezone ?? null,
  };
}
