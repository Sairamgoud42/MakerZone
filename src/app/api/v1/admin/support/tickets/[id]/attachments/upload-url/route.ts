// POST /api/v1/admin/support/tickets/{id}/attachments/upload-url { mime, size }
// → { path, uploadUrl, token, bucket, maxBytes } (Task 12.2): a signed URL
// for support to add a file to a ticket (PDF, PNG, JPEG or WebP, up to
// 10 MB, 20 a ticket; a closed one: 409). Then POST …/attachments. Any
// platform admin with MFA.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { attachmentUploadUrlSchema } from "@/modules/support";
import { adminPrepareAttachment } from "@/modules/support/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (
    request,
    context: RouteContext<"/api/v1/admin/support/tickets/[id]/attachments/upload-url">,
  ) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, attachmentUploadUrlSchema);
    return adminPrepareAttachment(ctx.client, id, input);
  },
  { name: "/api/v1/admin/support/tickets/[id]/attachments/upload-url" },
);
