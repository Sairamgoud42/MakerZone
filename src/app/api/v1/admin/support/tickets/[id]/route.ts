// /api/v1/admin/support/tickets/{id} (Task 12.1), any platform admin with MFA
//   GET    the ticket with everything, internal notes included
//   PATCH  any of { status, priority, assignedTo (a platform admin's user id,
//          or null) }; 200 with the ticket. Before the first reply, the SLA
//          follows the priority. Resolving tells the one who opened it.
//          Audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminTicketChangesSchema } from "@/modules/support";
import { adminGetTicket, adminUpdateTicket } from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/admin/support/tickets/[id]">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return adminGetTicket(ctx.client, id);
  },
  { name: "/api/v1/admin/support/tickets/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/admin/support/tickets/[id]">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const changes = await parseJson(request, adminTicketChangesSchema);
    return adminUpdateTicket(ctx.client, id, changes);
  },
  { name: "/api/v1/admin/support/tickets/[id]" },
);
