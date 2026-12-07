// POST /api/v1/appointments/{id}/check-in (Task 7.8): { version } → checked in, from the
// appointment's day (from booked, confirmed, or a no-show who turned up after all).
import { statusRoute } from "../status-route";

export const POST = statusRoute("checked_in");
