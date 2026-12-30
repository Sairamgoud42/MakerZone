// POST /api/v1/admin/domains/{id}/check → 204 (Task 12.4): checks a
// business's custom domain now. Any platform admin with MFA.
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminRequestDomainCheck, checkDomainNow } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/domains/[id]/check">) => {
    const ctx = await getAdminContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    await adminRequestDomainCheck(ctx.client, id);
    await checkDomainNow(id);
    return new Response(null, { status: 204 });
  },
  { name: "/api/v1/admin/domains/[id]/check" },
);
