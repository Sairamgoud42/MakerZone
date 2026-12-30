// PUT /api/v1/support/tickets/{id}/rating { rating (1–5), comment? } (Task
// 12.1): how the help was, once the ticket is resolved or closed; a later
// rating replaces it. 204.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { ticketRatingSchema } from "@/modules/support";
import { rateTicket } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/support/tickets/[id]/rating">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, ticketRatingSchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.view",
      allowInactiveSubscription: true,
    });
    await rateTicket(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/support/tickets/[id]/rating" },
);
