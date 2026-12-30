// DELETE /api/v1/domains/{id} → { status } (Task 12.4,
// business_admin.settings.manage): "removed", or "removing" while it is taken
// off the hosting provider (right after this response; the domain job retries).
// It stops serving the site at once. Removing it twice is fine.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import {
  checkDomainSoon,
  getRequestContext,
  invalidateHostCache,
  removeCustomDomain,
  requireAccess,
} from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/domains/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.manage" });
    const status = await removeCustomDomain(ctx.client, ctx.tenant.id, id);
    invalidateHostCache();
    if (status === "removing") checkDomainSoon(id);
    return { status };
  },
  { name: "/api/v1/domains/[id]" },
);
