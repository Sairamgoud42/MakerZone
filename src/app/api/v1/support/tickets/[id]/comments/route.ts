// POST /api/v1/support/tickets/{id}/comments { body } → 201 { id } (Task 12.1):
// a reply from the business (support.ticket.create). The ticket waits on
// support again; a resolved one opens again; a closed one: 409.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { ticketReplySchema } from "@/modules/support";
import { replyToTicket } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/support/tickets/[id]/comments">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, ticketReplySchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.create",
      allowInactiveSubscription: true,
    });
    const messageId = await replyToTicket(ctx.client, ctx.tenant.id, id, input);
    return Response.json({ id: messageId }, { status: 201 });
  },
  { name: "/api/v1/support/tickets/[id]/comments" },
);
