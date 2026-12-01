// POST /api/v1/admin/platform-users/{userId}/reset-mfa { reason } (FR-SA-10):
// remove another admin's authenticators (lost phone); they set one up again at
// their next sign-in. Super Admins; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { reasonSchema } from "@/modules/saas";
import { getAdminContext, resetPlatformUserMfa } from "@/modules/saas/server";

const paramsSchema = z.object({ userId: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/platform-users/[userId]/reset-mfa">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { userId } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, reasonSchema);
    return { factorsRemoved: await resetPlatformUserMfa(ctx.client, userId, reason) };
  },
  { name: "/api/v1/admin/platform-users/[userId]/reset-mfa" },
);
