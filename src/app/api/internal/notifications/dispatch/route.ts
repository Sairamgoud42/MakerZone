// GET /api/internal/notifications/dispatch: sends due notifications (§20).
// Called by a scheduler (Vercel Cron sends "Authorization: Bearer $CRON_SECRET").
// Without CRON_SECRET it answers 404, except in development (manual runs).
import { timingSafeEqual } from "node:crypto";

import { AppError } from "@/lib/errors";
import { serverEnv } from "@/lib/env/server";
import { route } from "@/lib/http";
import { bearerToken } from "@/lib/supabase/request";
import { dispatchNotifications } from "@/modules/notifications/server";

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
    return dispatchNotifications({ limit: 50 });
  },
  { name: "/api/internal/notifications/dispatch", quiet: true },
);
