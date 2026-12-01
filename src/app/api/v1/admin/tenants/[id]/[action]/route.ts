// POST /api/v1/admin/tenants/{id}/suspend | activate | close  { reason }
// (FR-SA-02). Super Admins with MFA; audited, the owner is emailed.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { invalidateHostCache } from "@/modules/tenants/server";
import { STATUS_ACTIONS, tenantStatusChangeSchema, type StatusAction } from "@/modules/saas";
import { dispatchSoon } from "@/modules/notifications/server";
import { getAdminContext, setTenantStatus } from "@/modules/saas/server";

const paramsSchema = z.object({
  id: z.uuid(),
  action: z.enum(Object.keys(STATUS_ACTIONS) as [StatusAction, ...StatusAction[]]),
});

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/[action]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id, action } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, tenantStatusChangeSchema);
    await setTenantStatus(ctx.client, id, STATUS_ACTIONS[action], reason);
    invalidateHostCache(); // the business's public site follows its status
    dispatchSoon(); // the owner's email
    return undefined;
  },
  { name: "/api/v1/admin/tenants/[id]/[action]" },
);
