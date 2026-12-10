/**
 * Readiness (requirements §8.O): can the app do its work right now?
 *
 *   database       answers a query within 5 seconds
 *   notifications  nothing queued has waited more than 15 minutes past its send
 *                  time. The dispatcher runs on a schedule and after requests,
 *                  so a backlog means the schedule stopped or sending is stuck.
 *
 * GET /api/health/ready serves this to the uptime monitor (503 unless every
 * check is "ok"). The answer is public, so it holds no counts: those are logged
 * here and shown on the Super Admin dashboard.
 */
import "server-only";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const READINESS_TIMEOUT_MS = 5_000;
export const NOTIFICATIONS_LATE_AFTER_MINUTES = 15;

export interface Readiness {
  status: "ok" | "fail";
  checks: {
    database: "ok" | "fail";
    notifications: "ok" | "delayed" | "unknown";
  };
}

/** Counts notifications still queued 15+ minutes after their send time. */
async function countLateNotifications(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - NOTIFICATIONS_LATE_AFTER_MINUTES * 60_000);
  const { count, error } = await getSupabaseAdminClient()
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("status", "queued")
    .lt("send_at", cutoff.toISOString())
    .abortSignal(AbortSignal.timeout(READINESS_TIMEOUT_MS));
  if (error) throw error;
  return count ?? 0;
}

export async function checkReadiness(now: Date = new Date()): Promise<Readiness> {
  let late: number;
  try {
    late = await countLateNotifications(now);
  } catch (err) {
    // warn, not error: the uptime monitor alerts on the 503.
    logger.warn("readiness: database check failed", { err });
    return { status: "fail", checks: { database: "fail", notifications: "unknown" } };
  }

  if (late > 0) {
    logger.warn("readiness: notifications delayed", {
      late_notifications: late,
      late_after_minutes: NOTIFICATIONS_LATE_AFTER_MINUTES,
    });
    return { status: "fail", checks: { database: "ok", notifications: "delayed" } };
  }
  return { status: "ok", checks: { database: "ok", notifications: "ok" } };
}
