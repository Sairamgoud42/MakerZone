// PUT /api/v1/members/{id}/access: a member's roles and branch scope
//   { roleIds: [...], allBranches: boolean, branchIds?: [...] }
//   (business_admin.user.update, all branches). Never the owner or yourself;
//   never the Owner role or permissions the caller does not hold.
// The guard runs first; update_member_access checks again and audits.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { memberAccessSchema } from "@/modules/tenants";
import { getRequestContext, requireAccess, updateMemberAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PUT = route(
  async (request, context: RouteContext<"/api/v1/members/[id]/access">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, memberAccessSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.user.update" });
    await updateMemberAccess(ctx.client, id, input);
    return { id, ...input, branchIds: input.allBranches ? [] : input.branchIds };
  },
  { name: "/api/v1/members/[id]/access" },
);
