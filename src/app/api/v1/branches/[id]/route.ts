// /api/v1/branches/{id}
//   GET    one branch (members of its business)
//   PATCH  edit fields (branch.update; branch managers: their own branches),
//          isActive (branch.delete), isDefault: true (branch.update, all branches)
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { updateBranchSchema } from "@/modules/tenants";
import { getBranch, updateBranch } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const GET = route(
  async (request, context: RouteContext<"/api/v1/branches/[id]">) => {
    const { client } = await createAuthenticatedClient(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return getBranch(client, id);
  },
  { name: "/api/v1/branches/[id]" },
);

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/branches/[id]">) => {
    const { client } = await createAuthenticatedClient(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateBranchSchema);
    return updateBranch(client, id, input);
  },
  { name: "/api/v1/branches/[id]" },
);
