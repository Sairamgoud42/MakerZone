// GET /api/v1/support/tickets/{id}/attachments/{attachmentId}/content
// (Task 12.2): redirects to a fresh 5-minute signed URL, so the app can use
// plain links and every click is checked again. ?download=1 saves the file
// under its name. The files of tickets the caller sees, never support's
// internal ones (404). support.ticket.view.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { attachmentContentQuerySchema } from "@/modules/support";
import { attachmentLink } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid(), attachmentId: z.uuid() });

export const GET = route(
  async (
    request,
    context: RouteContext<"/api/v1/support/tickets/[id]/attachments/[attachmentId]/content">,
  ) => {
    const ctx = await getRequestContext(request);
    const { id, attachmentId } = await parseParams(context.params, paramsSchema);
    const { download } = parseQuery(request, attachmentContentQuerySchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.view",
      allowInactiveSubscription: true,
    });
    const { url } = await attachmentLink(ctx.client, ctx.tenant.id, id, attachmentId, {
      download,
    });
    return new Response(null, {
      status: 302,
      headers: {
        location: url,
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    });
  },
  { name: "/api/v1/support/tickets/[id]/attachments/[attachmentId]/content" },
);
