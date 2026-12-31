// GET /api/internal/domains/check: the custom domain job (Task 12.4). Looks
// for the TXT records of new domains, connects verified ones to the hosting
// provider, waits for their DNS and certificate, re-checks working domains
// every 6 hours and takes removed ones off the provider. Up to 20 domains a
// run; the database says when each is due (sooner while a domain is new).
// Call it every 10 minutes with "Authorization: Bearer $CRON_SECRET";
// running it twice at once is harmless (each domain is claimed by one run).
// Without CRON_SECRET it answers 404, except in development (manual runs).
import { AppError } from "@/lib/errors";
import { isCronRequest, route } from "@/lib/http";
import { runDomainChecks } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    if (!isCronRequest(request)) throw new AppError("NOT_FOUND");
    return runDomainChecks();
  },
  { name: "/api/internal/domains/check", quiet: true },
);
