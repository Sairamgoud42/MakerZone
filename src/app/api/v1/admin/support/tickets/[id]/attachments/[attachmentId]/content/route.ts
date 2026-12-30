// GET /api/v1/admin/support/tickets/{id}/attachments/{attachmentId}/content
// (Task 12.2): redirects to a fresh 5-minute signed URL to any file on the
// ticket, internal ones too. ?download=1 saves it under its name. Any
// platform admin with MFA.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { attachmentContentQuerySchema } from "@/modules/support";
import { adminAttachmentLink } from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid(), attachmentId: z.uuid() });

export const GET = route(
  async (
    request,
    context: RouteContext<"/api/v1/admin/support/tickets/[id]/attachments/[attachmentId]/content">,
  ) => {
    const ctx = await getAdminContext(request);
    const { id, attachmentId } = await parseParams(context.params, paramsSchema);
    const { download } = parseQuery(request, attachmentContentQuerySchema);
    const { url } = await adminAttachmentLink(ctx.client, id, attachmentId, { download });
    return new Response(null, {
      status: 302,
      headers: {
        location: url,
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    });
  },
  { name: "/api/v1/admin/support/tickets/[id]/attachments/[attachmentId]/content" },
);
