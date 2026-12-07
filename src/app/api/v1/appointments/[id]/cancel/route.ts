// POST /api/v1/appointments/{id}/cancel (Task 7.8): { version, reason? } → cancelled (from
// booked, confirmed or checked in); its time is free again. Final. Past the booking
// rules' cut-off it is recorded as late.
import { statusRoute } from "../status-route";

export const POST = statusRoute("cancelled");
