// GET /api/v1/files/{id}/content (FR-CORE-10): redirects to a fresh 5-minute
// signed URL, so the app can use plain links (View / Download) and every
// click is checked again. ?download=1 saves the file under its name.
import { z } from "zod";

import { parseParams, parseQuery, route } from "@/lib/http";
import { fileLinkQuerySchema } from "@/modules/core";
import { getFileLink } from "@/modules/core/server";
import { getRequestContext } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/files/[id]/content">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { download } = parseQuery(request, fileLinkQuerySchema);
    const { url } = await getFileLink(ctx.client, ctx.tenant.id, id, { download });
    return new Response(null, {
      status: 302,
      headers: {
        location: url,
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    });
  },
  { name: "/api/v1/files/[id]/content" },
);
