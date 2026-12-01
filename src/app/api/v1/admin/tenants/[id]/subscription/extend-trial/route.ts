// POST /api/v1/admin/tenants/{id}/subscription/extend-trial { days, reason }
// (FR-SA-07): more trial days. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { extendTrialSchema } from "@/modules/saas";
import { extendTrial, getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (
    request,
    context: RouteContext<"/api/v1/admin/tenants/[id]/subscription/extend-trial">,
  ) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id } = await parseParams(context.params, paramsSchema);
    const { days, reason } = await parseJson(request, extendTrialSchema);
    return extendTrial(ctx.client, id, days, reason);
  },
  { name: "/api/v1/admin/tenants/[id]/subscription/extend-trial" },
);
