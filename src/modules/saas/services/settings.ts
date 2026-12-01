/**
 * Platform settings (FR-SA-11) and the maintenance banner everyone sees.
 * Changes go through admin_set_setting() (Super Admin, reason, audited); the
 * banner is read with the public platform_notice() and cached for a minute,
 * tagged so a change shows at once.
 */
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import { z } from "zod";

import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import { BANNER_LEVELS, parseSettingValue, type BannerLevel, type SettingKey } from "../settings";

type Client = SupabaseClient<Database>;

/** Cache tag of the maintenance banner; expire it after changing the setting. */
export const PLATFORM_NOTICE_TAG = "platform-notice";

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
  },
};

const listSchema = z.array(
  z
    .object({
      key: z.string(),
      value: z.json(),
      description: z.string().nullable(),
      updated_at: z.string(),
      updated_by_email: z.string().nullable(),
    })
    .transform((s) => ({
      key: s.key,
      value: s.value,
      description: s.description,
      updatedAt: s.updated_at,
      updatedByEmail: s.updated_by_email,
    })),
);
export type PlatformSetting = z.infer<typeof listSchema>[number];

export async function listSettings(client: Client): Promise<PlatformSetting[]> {
  const { data, error } = await client.rpc("admin_list_settings");
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  const parsed = listSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_list_settings returned an unexpected shape"),
    });
  }
  return parsed.data;
}

/** Checks the value for the key, then saves it (unchanged values are a no-op). */
export async function setSetting(
  client: Client,
  key: SettingKey,
  value: unknown,
  reason: string,
): Promise<void> {
  const checked = parseSettingValue(key, value);
  const { error } = await client.rpc("admin_set_setting", {
    p_key: key,
    p_value: (checked ?? null) as Json,
    p_reason: reason,
  });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
}

export interface PlatformNotice {
  message: string;
  level: BannerLevel;
}

const noticeSchema = z.object({ message: z.string(), level: z.enum(BANNER_LEVELS) }).nullable();

/**
 * The maintenance banner, or null. Cached (no session: public function) for a
 * minute; admin changes expire the tag. Never throws: no banner beats a broken page.
 */
export async function getPlatformNotice(): Promise<PlatformNotice | null> {
  "use cache";
  cacheTag(PLATFORM_NOTICE_TAG);
  cacheLife("minutes");
  try {
    const anon = createClient<Database>(
      publicEnv.NEXT_PUBLIC_SUPABASE_URL,
      publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
    );
    const { data, error } = await anon.rpc("platform_notice");
    if (error) throw error;
    return noticeSchema.parse(data);
  } catch (err) {
    logger.warn("platform notice unavailable", { err });
    return null;
  }
}
