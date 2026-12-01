// GET /api/v1/admin/tenants/{id}/entitlements: modules the business can use
// (and why) and every limit — plan, override, enforced — against current usage.
// Platform admins with MFA.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAdminContext, getEntitlements } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/entitlements">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return getEntitlements(ctx.client, id);
  },
  { name: "/api/v1/admin/tenants/[id]/entitlements" },
);
