// POST /api/v1/admin/support/tickets/{id}/attachments { path, name?, internal? }
// → 201 { id } (Task 12.2): adds support's uploaded file to the ticket. With
// internal: true only support sees it. Checked like the business's (first
// bytes, type and size from Storage). Audited. Any platform admin with MFA.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminAddAttachmentSchema } from "@/modules/support";
import { adminAddAttachment } from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/support/tickets/[id]/attachments">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, adminAddAttachmentSchema);
    const attachmentId = await adminAddAttachment(ctx.client, id, input);
    return Response.json({ id: attachmentId }, { status: 201 });
  },
  { name: "/api/v1/admin/support/tickets/[id]/attachments" },
);
