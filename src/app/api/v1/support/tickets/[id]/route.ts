// /api/v1/support/tickets/{id} (Task 12.1)
//   GET    the ticket with its conversation and history, without support's
//          internal notes (support.ticket.view: one's own, or any with
//          support.ticket.update)
//   PATCH  { status: "closed" }: closes it; 204. A closed ticket takes no
//          more replies.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { ticketChangesSchema } from "@/modules/support";
import { closeTicket, getTicket } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/support/tickets/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.view",
      allowInactiveSubscription: true,
    });
    return getTicket(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/support/tickets/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/support/tickets/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    await parseJson(request, ticketChangesSchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.view",
      allowInactiveSubscription: true,
    });
    await closeTicket(ctx.client, ctx.tenant.id, id);
  },
  { name: "/api/v1/support/tickets/[id]" },
);
