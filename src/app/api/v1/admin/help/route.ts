// GET /api/v1/admin/help → { categories, articles, faqs } (Task 12.3): the
// whole help centre, drafts too; articles without their bodies. Any
// platform admin with MFA.
import { route } from "@/lib/http";
import { getAdminContext } from "@/modules/saas/server";
import { adminListHelp } from "@/modules/support/server";

export const GET = route(
  async (request) => {
    const ctx = await getAdminContext(request);
    return adminListHelp(ctx.client);
  },
  { name: "/api/v1/admin/help" },
);
