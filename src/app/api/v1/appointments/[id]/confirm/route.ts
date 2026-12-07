// POST /api/v1/appointments/{id}/confirm (Task 7.8): { version } → confirmed (from booked).
import { statusRoute } from "../status-route";

export const POST = statusRoute("confirmed");
