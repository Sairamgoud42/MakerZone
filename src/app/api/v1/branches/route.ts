// /api/v1/branches (§19.2), for the business in X-Tenant-Id (or the web cookie).
//   GET   list (members; ?includeInactive=true for deactivated ones too)
//   POST  create (business_admin.branch.create, all branches; plan limit)
import { parseJson, parseQuery, route } from "@/lib/http";
import { requireTenantId } from "@/lib/http/tenant-context";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { createBranchSchema, listBranchesQuerySchema } from "@/modules/tenants";
import { createBranch, listBranches } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const tenantId = requireTenantId(request);
    const { includeInactive } = parseQuery(request, listBranchesQuerySchema);
    return { data: await listBranches(client, tenantId, { includeInactive }) };
  },
  { name: "/api/v1/branches" },
);

export const POST = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const tenantId = requireTenantId(request);
    const input = await parseJson(request, createBranchSchema);
    return Response.json(await createBranch(client, tenantId, input), { status: 201 });
  },
  { name: "/api/v1/branches" },
);
