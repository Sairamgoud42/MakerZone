// /api/v1/branches/{id}, a branch of the active business
//   GET    one branch (business_admin.branch.view)
//   PATCH  edit fields (branch.update, in the caller's branch scope),
//          isActive (branch.delete), isDefault: true (branch.update)
// The guard runs first; update_branch checks again (including "all branches"
// for activation and the default).
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { parseJson, parseParams, route } from "@/lib/http";
import { updateBranchSchema } from "@/modules/tenants";
import {
  getBranch,
  getRequestContext,
  requireAccess,
  updateBranch,
  type RequestContext,
} from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

/** The branch, if it belongs to the active business. */
async function branchOfActiveBusiness(ctx: RequestContext, id: string) {
  const branch = await getBranch(ctx.client, id);
  if (branch.tenantId !== ctx.tenant.id) {
    throw new AppError("NOT_FOUND", { message: "Branch not found." });
  }
  return branch;
}

export const GET = route(
  async (request, context: RouteContext<"/api/v1/branches/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.branch.view" });
    return branchOfActiveBusiness(ctx, id);
  },
  { name: "/api/v1/branches/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/branches/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateBranchSchema);
    const branch = await branchOfActiveBusiness(ctx, id);

    const { isActive, isDefault, ...fields } = input;
    if (Object.values(fields).some((v) => v !== undefined) || isDefault) {
      requireAccess(ctx, {
        module: "business_admin",
        permission: "business_admin.branch.update",
        branchId: isDefault ? undefined : id,
      });
    }
    if (isActive !== undefined) {
      requireAccess(ctx, {
        module: "business_admin",
        permission: "business_admin.branch.delete",
        // Reactivating counts against the branch limit.
        quota: isActive && !branch.isActive ? { metric: "branches" } : undefined,
      });
    }
    return updateBranch(ctx.client, id, input);
  },
  { name: "/api/v1/branches/[id]" },
);
