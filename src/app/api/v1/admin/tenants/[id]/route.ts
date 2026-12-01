// GET /api/v1/admin/tenants/{id}: one business in detail (audited as
// tenant.viewed). Platform admins with MFA.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAdminContext, getTenant } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return getTenant(ctx.client, id);
  },
  { name: "/api/v1/admin/tenants/[id]" },
);
