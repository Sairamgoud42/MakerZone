// GET /api/internal/notifications/dispatch: sends due notifications (§20).
// Called by a scheduler (Vercel Cron sends "Authorization: Bearer $CRON_SECRET").
// Without CRON_SECRET it answers 404, except in development (manual runs).
import { timingSafeEqual } from "node:crypto";

import * as Sentry from "@sentry/nextjs";

import { AppError } from "@/lib/errors";
import { publicEnv } from "@/lib/env/public";
import { serverEnv } from "@/lib/env/server";
import { route } from "@/lib/http";
import { bearerToken } from "@/lib/supabase/request";
import { dispatchNotifications } from "@/modules/notifications/server";

// Sentry Crons (§8.O job monitoring): each production run checks in, and Sentry
// opens an issue when runs stop (none for 5 + 5 minutes) or one fails or hangs.
// The scheduler must call this route at least every 5 minutes. Sentry creates
// the monitor on the first check-in; a no-op until NEXT_PUBLIC_SENTRY_DSN is set.
const DISPATCH_MONITOR = "notifications-dispatch";
const monitorConfig = {
  schedule: { type: "interval", value: 5, unit: "minute" },
  checkinMargin: 5,
  maxRuntime: 5,
} as const;

function authorised(request: Request): boolean {
  const secret = serverEnv.CRON_SECRET;
  if (!secret) return serverEnv.NODE_ENV === "development";
  const given = Buffer.from(bearerToken(request) ?? "");
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const GET = route(
  async (request) => {
    if (!authorised(request)) throw new AppError("NOT_FOUND");
    const run = () => dispatchNotifications({ limit: 50 });
    // Only production has a schedule to watch; previews and local runs are manual.
    if (publicEnv.NEXT_PUBLIC_VERCEL_ENV !== "production") return run();
    return Sentry.withMonitor(DISPATCH_MONITOR, run, monitorConfig);
  },
  { name: "/api/internal/notifications/dispatch", quiet: true },
);
