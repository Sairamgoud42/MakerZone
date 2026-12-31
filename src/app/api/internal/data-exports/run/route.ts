// GET /api/internal/data-exports/run: the data export job (Task 12.6).
// Writes the exports owners asked for as ZIP parts, a few minutes of work
// per run (big exports continue in the next run), and deletes the files of
// exports past their 7 days. Call it every 5 minutes with
// "Authorization: Bearer $CRON_SECRET"; running it twice at once is harmless
// (each export is claimed by one run). Without CRON_SECRET it answers 404,
// except in development (manual runs).
import { AppError } from "@/lib/errors";
import { isCronRequest, route } from "@/lib/http";
import { runDataExports } from "@/modules/privacy/server";

// Each run works about 200 seconds, then hands over.
export const maxDuration = 300;

export const GET = route(
  async (request) => {
    if (!isCronRequest(request)) throw new AppError("NOT_FOUND");
    return runDataExports();
  },
  { name: "/api/internal/data-exports/run", quiet: true },
);
