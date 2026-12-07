// POST /api/v1/appointments/{id}/no-show (Task 7.8): { version, reason? } → a no-show (from
// booked or confirmed), once its start has passed; its time is free again.
import { statusRoute } from "../status-route";

export const POST = statusRoute("no_show");
