// POST /api/v1/support/tickets/{id}/attachments/upload-url { mime, size }
// → { path, uploadUrl, token, bucket, maxBytes } (Task 12.2): a signed URL
// to upload one file to the ticket: a PDF, PNG, JPEG or WebP, up to 10 MB,
// 20 a ticket. PUT the file to uploadUrl (or uploadToSignedUrl with the
// token), then POST …/attachments { path, name }. support.ticket.create, on
// a ticket the caller sees; a closed one: 409. Ticket files don't use the
// plan's file storage.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { attachmentUploadUrlSchema } from "@/modules/support";
import { prepareAttachment } from "@/modules/support/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/support/tickets/[id]/attachments/upload-url">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, attachmentUploadUrlSchema);
    requireAccess(ctx, {
      module: "support",
      permission: "support.ticket.create",
      allowInactiveSubscription: true,
    });
    return prepareAttachment(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/support/tickets/[id]/attachments/upload-url" },
);
