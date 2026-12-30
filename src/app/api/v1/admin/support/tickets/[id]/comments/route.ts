// POST /api/v1/admin/support/tickets/{id}/comments { body, internal?, status? }
// → 201 { id } (Task 12.1): a reply from support, or with internal: true a
// note the business never sees. A reply waits on the business unless status
// (pending_customer, pending_internal, resolved) says otherwise; the first
// one meets the SLA. The one who opened the ticket is told of replies.
// Audited. Any platform admin with MFA.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminTicketReplySchema } from "@/modules/support";
import { adminReplyToTicket } from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/support/tickets/[id]/comments">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, adminTicketReplySchema);
    const messageId = await adminReplyToTicket(ctx.client, id, input);
    return Response.json({ id: messageId }, { status: 201 });
  },
  { name: "/api/v1/admin/support/tickets/[id]/comments" },
);
