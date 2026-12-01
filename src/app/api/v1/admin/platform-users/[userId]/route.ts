// PATCH /api/v1/admin/platform-users/{userId} { role?, isActive?, reason }
// (FR-SA-10): change another admin's role or (de)activate them. Super Admins;
// not your own access; the last Super Admin stays; audited.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { updatePlatformUserSchema } from "@/modules/saas";
import { getAdminContext, updatePlatformUser } from "@/modules/saas/server";

const paramsSchema = z.object({ userId: z.uuid() });

export const PATCH = route(
  async (request, context: RouteContext<"/api/v1/admin/platform-users/[userId]">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { userId } = await parseParams(context.params, paramsSchema);
    await updatePlatformUser(
      ctx.client,
      userId,
      await parseJson(request, updatePlatformUserSchema),
    );
    return undefined;
  },
  { name: "/api/v1/admin/platform-users/[userId]" },
);
