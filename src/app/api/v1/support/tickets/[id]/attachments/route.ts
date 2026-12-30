// POST /api/v1/support/tickets/{id}/attachments { path, name? } → 201 { id }
// (Task 12.2): adds an uploaded file to the ticket. The first bytes must be
// a PDF, PNG, JPEG or WebP whose type matches the path, or the upload is
// deleted (422); the type and size are taken from what Storage saw. Adding
// the same upload again gives the same id. support.ticket.create. Audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { addAttachmentSchema } from "@/modules/support";
import { addAttachment } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/support/tickets/[id]/attachments">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, addAttachmentSchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.create",
      allowInactiveSubscription: true,
    });
    const attachmentId = await addAttachment(ctx.client, ctx.tenant.id, id, input);
    return Response.json({ id: attachmentId }, { status: 201 });
  },
  { name: "/api/v1/support/tickets/[id]/attachments" },
);
