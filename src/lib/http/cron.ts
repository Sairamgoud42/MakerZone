// The shared secret of scheduled jobs (/api/internal/*): a scheduler sends
// "Authorization: Bearer $CRON_SECRET" (as Vercel Cron does). Without
// CRON_SECRET only development is let in, for manual runs.
import { timingSafeEqual } from "node:crypto";

import { serverEnv } from "@/lib/env/server";
import { bearerToken } from "@/lib/supabase/request";

/** Whether the request carries the cron secret (compared in constant time). */
export function isCronRequest(request: Request): boolean {
  const secret = serverEnv.CRON_SECRET;
  if (!secret) return serverEnv.NODE_ENV === "development";
  const given = Buffer.from(bearerToken(request) ?? "");
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
