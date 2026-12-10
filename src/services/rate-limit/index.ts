/**
 * Rate limits (§26.1) for public endpoints: fixed windows counted in the
 * database (public.take_rate_limits, service role), so every server instance
 * shares them. Keys are stored only as SHA-256 hashes.
 *
 *   await takeRateLimits([
 *     { bucket: "portal.book.ip", key: `${tenantId}:${ip}`, windowSeconds: 3600, max: 10 },
 *   ]);
 *
 * Every limit counts the request; over any one of them → RATE_LIMITED (429)
 * with details.retryAfterSeconds.
 */
import "server-only";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export interface RateLimit {
  /** What is counted, e.g. "portal.book.ip" (lower-case letters, digits, . _ -). */
  bucket: string;
  /** Who it is counted for, e.g. "<tenant>:<ip>". Hashed before it is stored. */
  key: string;
  windowSeconds: number;
  max: number;
}

export async function takeRateLimits(limits: readonly RateLimit[]): Promise<void> {
  if (limits.length === 0) return;
  const { data, error } = await getSupabaseAdminClient().rpc("take_rate_limits", {
    p_limits: limits.map((l) => ({
      bucket: l.bucket,
      key: l.key,
      window_seconds: l.windowSeconds,
      max: l.max,
    })),
  });
  if (error) throw new AppError("INTERNAL", { message: "Rate limits unavailable.", cause: error });
  const wait = Number(data ?? 0);
  if (wait > 0) {
    throw new AppError("RATE_LIMITED", {
      message:
        wait > 90
          ? `Too many requests. Try again in ${Math.ceil(wait / 60)} minutes.`
          : "Too many requests. Try again in a minute.",
      details: { retryAfterSeconds: wait },
    });
  }
}
