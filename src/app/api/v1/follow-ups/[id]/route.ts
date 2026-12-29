// /api/v1/follow-ups/{id} (Task 11.5)
//   PATCH  any of note, dueAt, assignedTo, status (open, done, cancelled); 204.
//          The one it's for and the one who added it need crm.note.create,
//          anyone else crm.note.update: the database checks which.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updateFollowUpSchema } from "@/modules/crm";
import { updateFollowUp } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/follow-ups/[id]">) => {
    const ctx = await getRequestContext(request);
    const { id } = await parseParams(context.params, paramsSchema);
    const input = await parseJson(request, updateFollowUpSchema);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    await updateFollowUp(ctx.client, ctx.tenant.id, id, input);
  },
  { name: "/api/v1/follow-ups/[id]" },
);
