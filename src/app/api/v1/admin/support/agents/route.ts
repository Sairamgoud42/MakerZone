// GET /api/v1/admin/support/agents { data: [{ userId, name, role }] } (Task
// 12.1): the platform admins a ticket can be assigned to. Any platform admin
// with MFA.
import { route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { listSupportAgents } from "@/modules/support/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return { data: await listSupportAgents(ctx.client) };
  },
  { name: "/api/v1/admin/support/agents" },
);
