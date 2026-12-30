// GET /api/internal/crm/reminders: the customer reminder job (Task 11.10).
// Queues the day's birthday, anniversary and re-visit messages for each
// business that sends them, once a day from its send hour in its time zone;
// the dispatcher sends them. Call it hourly with "Authorization: Bearer
// $CRON_SECRET"; running it more often or twice at once is harmless. Without
// CRON_SECRET it answers 404, except in development (manual runs).
import { AppError } from "@/lib/errors";
import { isCronRequest, route } from "@/lib/http";
import { runCustomerReminders } from "@/modules/crm/server";

export const GET = route(
  async (request) => {
    if (!isCronRequest(request)) throw new AppError("NOT_FOUND");
    return runCustomerReminders();
  },
  { name: "/api/internal/crm/reminders", quiet: true },
);
