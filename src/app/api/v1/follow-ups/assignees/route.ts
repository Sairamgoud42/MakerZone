// /api/v1/follow-ups/assignees (Task 11.5)
//   GET  { data: [{ id, name }] }: who a follow-up can be for (crm.note.view)
import { route } from "@/lib/http";
import { listFollowUpAssignees } from "@/modules/crm/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "crm", permission: "crm.note.view" });
    return { data: await listFollowUpAssignees(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/follow-ups/assignees" },
);
