// DELETE /api/v1/admin/domains/{id} { reason } → { status } (Task 12.4): takes
// a business's custom domain away, say one it doesn't own or that is misused.
// Audited with the reason, which the business's owners are told. Any platform
// admin with MFA.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminRemoveDomainSchema } from "@/modules/tenants";
import { adminRemoveDomain, checkDomainSoon, invalidateHostCache } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/admin/domains/[id]">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, adminRemoveDomainSchema);
    const status = await adminRemoveDomain(ctx.client, id, reason);
    invalidateHostCache();
    if (status === "removing") checkDomainSoon(id);
    return { status };
  },
  { name: "/api/v1/admin/domains/[id]" },
);
