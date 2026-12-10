// Readiness check (requirements §8.O) for the uptime monitor: 200 when the
// database answers and notifications go out on time, 503 otherwise. The body
// names the failing check and nothing more: this route is public.
import { route } from "@/lib/http";
import { checkReadiness } from "@/modules/saas/server";

export const GET = route(
  async () => {
    const readiness = await checkReadiness();
    return Response.json(readiness, {
      status: readiness.status === "ok" ? 200 : 503,
      headers: { "cache-control": "no-store" },
    });
  },
  { name: "/api/health/ready", quiet: true },
);
