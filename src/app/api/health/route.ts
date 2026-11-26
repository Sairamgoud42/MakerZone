// Liveness check (requirements §8.O) for uptime monitors and post-deploy smoke tests.
// It does not touch the database; `/api/health/ready` (DB + queue) comes with Phase 2.
import { publicEnv } from "@/lib/env/public";
import { route } from "@/lib/http";

export const GET = route(
  () =>
    Response.json(
      {
        status: "ok",
        environment: publicEnv.NEXT_PUBLIC_VERCEL_ENV,
        version: publicEnv.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev",
        time: new Date().toISOString(),
      },
      { headers: { "cache-control": "no-store" } },
    ),
  { name: "/api/health", quiet: true },
);
