// GET /api/v1/files/{id}/signed-url (FR-CORE-10): { url, expiresAt }, a
// 5-minute link to the file; ?download=1 makes browsers save it under its
// name. 404 unless the caller may see the file's record.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { fileLinkQuerySchema } from "@/modules/core";
import { getFileLink } from "@/modules/core/server";
import { getRequestContext } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/files/[id]/signed-url">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { download } = parseQuery(request, fileLinkQuerySchema);
    const link = await getFileLink(ctx.client, ctx.tenant.id, id, { download });
    return Response.json(link, { headers: { "cache-control": "private, no-store" } });
  },
  { name: "/api/v1/files/[id]/signed-url" },
);
