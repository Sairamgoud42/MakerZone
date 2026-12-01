// POST /api/v1/admin/tenants/{id}/subscription/comp { days, reason } (FR-SA-06):
// free paid days; clears past-due, grace and read-only. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { compSchema } from "@/modules/saas";
import { compSubscription, getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/subscription/comp">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id } = await parseParams(context.params, paramsSchema);
    const { days, reason } = await parseJson(request, compSchema);
    return compSubscription(ctx.client, id, days, reason);
  },
  { name: "/api/v1/admin/tenants/[id]/subscription/comp" },
);
