// GET /api/internal/bookings/deposits: the booking deposit job (Task 10.6).
// Asks the businesses' Razorpay accounts about the deposits that need it
// (deposits_to_check): pending ones (a customer who paid and closed the
// page), those whose 15 minutes ran out (the booking is cancelled and its
// time freed) and, hourly for a day, the expired ones (a late payment is
// refunded in full). Call it every 5 minutes with "Authorization: Bearer
// $CRON_SECRET"; running it more often or twice at once is harmless. Without
// CRON_SECRET it answers 404, except in development (manual runs).
import { AppError } from "@/lib/errors";
import { isCronRequest, route } from "@/lib/http";
import { runDepositSweep } from "@/modules/appointments/server";

export const GET = route(
  async (request) => {
    if (!isCronRequest(request)) throw new AppError("NOT_FOUND");
    return runDepositSweep();
  },
  { name: "/api/internal/bookings/deposits", quiet: true },
);
