// /api/v1/members/{id}, a member of the active business
//   PATCH  { status: "suspended" } deactivates, { status: "active" } reactivates
//          (business_admin.user.delete, all branches; reactivating counts
//          against the plan's user limit). Never the owner or yourself.
// The guard runs first; set_member_status checks again and audits.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { memberStatusSchema } from "@/modules/tenants";
import { getRequestContext, requireAccess, setMemberStatus } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/members/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const { status } = await parseJson(request, memberStatusSchema);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.user.delete",
      quota: status === "active" ? { metric: "users" } : undefined,
    });
    await setMemberStatus(ctx.client, id, status);
    return { id, status };
  },
  { name: "/api/v1/members/[id]" },
);
