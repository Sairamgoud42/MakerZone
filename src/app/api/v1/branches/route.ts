// /api/v1/branches (§19.2), for the active business (X-Tenant-Id or the web cookie).
//   GET   list (business_admin.branch.view; ?includeInactive=true for deactivated ones too)
//   POST  create (business_admin.branch.create, all branches; plan's branch limit)
// The guard runs first; create_branch and RLS check again in the database.
import { parseJson, parseQuery, route } from "@/lib/http";
import { createBranchSchema, listBranchesQuerySchema } from "@/modules/tenants";
import {
  createBranch,
  getRequestContext,
  listBranches,
  requireAccess,
} from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.branch.view" });
    const { includeInactive } = parseQuery(request, listBranchesQuerySchema);
    return { data: await listBranches(ctx.client, ctx.tenant.id, { includeInactive }) };
  },
  { name: "/api/v1/branches" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createBranchSchema);
    const { warnings } = requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.branch.create",
      quota: { metric: "branches" },
    });
    const branch = await createBranch(ctx.client, ctx.tenant.id, input);
    return Response.json({ ...branch, warnings }, { status: 201 });
  },
  { name: "/api/v1/branches" },
);
