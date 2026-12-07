// POST /api/v1/appointments/{id}/complete (Task 7.8): { version } → completed, from the
// appointment's day. Final.
import { statusRoute } from "../status-route";

export const POST = statusRoute("completed");
