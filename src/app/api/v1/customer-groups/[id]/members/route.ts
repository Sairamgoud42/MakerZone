// /api/v1/customer-groups/{id}/members (Task 11.5)
//   POST  { add?: [customerId], remove?: [customerId] }: up to 500 in all; one
//         already in, or not in, is left as is (crm.note.create); 200 with
//         { customerCount }
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { groupMembersSchema } from "@/modules/crm";
import { changeGroupMembers } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/customer-groups/[id]/members">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, groupMembersSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.create" });
    return { customerCount: await changeGroupMembers(ctx.client, ctx.tenant.id, id, input) };
  },
  { name: "/api/v1/customer-groups/[id]/members" },
);
