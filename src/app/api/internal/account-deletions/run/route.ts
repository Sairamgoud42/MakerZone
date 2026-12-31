// GET /api/internal/account-deletions/run: the account deletion job (Task 12.7).
// Reminds owners 3 days before, deletes the businesses whose 30 days are up
// (a few minutes of work per run; big ones continue in the next run), and
// purges the financial records kept once their 8 years are up. Call it every
// hour with "Authorization: Bearer $CRON_SECRET"; running it twice at once is
// harmless (each deletion is claimed by one run). Without CRON_SECRET it
// answers 404, except in development (manual runs).
import { AppError } from "@/lib/errors";
import { isCronRequest, route } from "@/lib/http";
import { dispatchSoon } from "@/modules/notifications/server";
import { runAccountDeletions } from "@/modules/privacy/server";

// Each run works about 200 seconds, then hands over.
export const maxDuration = 300;

export const GET = route(
  async (request) => {
    if (!isCronRequest(request)) throw new AppError("NOT_FOUND");
    const run = await runAccountDeletions();
    if (run.reminded > 0) dispatchSoon(); // the reminders
    return run;
  },
  { name: "/api/internal/account-deletions/run", quiet: true },
);
