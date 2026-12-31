// GET /api/v1/admin/tenants/{id}/deletion (Task 12.7): the business's latest
// account deletion with the job's progress, and its deletion audit (every
// step of every deletion, latest first). Platform admins.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAdminAccountDeletion } from "@/modules/privacy/server";
import { getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/deletion">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return getAdminAccountDeletion(ctx.client, id);
  },
  { name: "/api/v1/admin/tenants/[id]/deletion" },
);
