/**
 * Sign-in attempt monitoring (§26.1, Task 11.9): after repeated failed
 * sign-ins for an address, or from one IP, sign-in waits 15 minutes. The
 * failures are the login_failed rows of audit.auth_events (signIn records
 * them). A lockout is logged as login_locked and as a warning, which reaches
 * Sentry, so bursts raise an alert.
 *
 * Supabase Auth limits its own token endpoint as well; this covers our forms
 * and /api/v1/auth/login.
 */
import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/http/request-meta";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

import { recordAuthEvent } from "./auth-events";

/** Failed sign-ins in 15 minutes that pause signing in. */
export const SIGN_IN_LOCKOUT = { perEmail: 5, perIp: 20, minutes: 15 } as const;

const countsSchema = z.object({ email: z.number(), ip: z.number() });

/** Throws RATE_LIMITED while the address or the IP is paused. */
export async function assertSignInAllowed(email: string, meta: RequestMeta = {}): Promise<void> {
  let counts: z.infer<typeof countsSchema>;
  try {
    const { data, error } = await getSupabaseAdminClient().rpc("login_failures", {
      p_email: email,
      p_ip: meta.ip,
    });
    if (error) throw error;
    counts = countsSchema.parse(data);
  } catch (err) {
    // A failed check never locks everyone out.
    logger.warn("sign-in lockout check failed", { err });
    return;
  }
  if (counts.email < SIGN_IN_LOCKOUT.perEmail && counts.ip < SIGN_IN_LOCKOUT.perIp) return;

  logger.warn("sign-in paused after repeated failures", {
    ip: meta.ip,
    failures_for_address: counts.email,
    failures_from_ip: counts.ip,
  });
  await recordAuthEvent("login_locked", { email }, meta);
  throw new AppError("RATE_LIMITED", {
    message: `Too many failed sign-ins. Try again in ${SIGN_IN_LOCKOUT.minutes} minutes, or reset your password.`,
  });
}
