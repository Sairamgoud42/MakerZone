// POST /api/v1/admin/tenants/{id}/deletion/cancel { reason } (Task 12.7):
// cancels a scheduled account deletion when the owners can't (a suspended
// business, a lost sign-in). Super Admins with MFA; the owners are told, and
// the deletion audit keeps the reason. 409 once the deletion has started.
import { z } from "zod";

import { parseJson, parseParams, route } from "@/lib/http";
import { dispatchSoon } from "@/modules/notifications/server";
import { adminCancelDeletionSchema } from "@/modules/privacy";
import { adminCancelAccountDeletion } from "@/modules/privacy/server";
import { getAdminContext } from "@/modules/saas/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/admin/tenants/[id]/deletion/cancel">) => {
    const ctx = await getAdminContext(request, { roles: ["super_admin"] });
    const { id } = await parseParams(context.params, paramsSchema);
    const { reason } = await parseJson(request, adminCancelDeletionSchema);
    const deletion = await adminCancelAccountDeletion(ctx.client, id, reason);
    dispatchSoon(); // the owners' emails
    return deletion;
  },
  { name: "/api/v1/admin/tenants/[id]/deletion/cancel" },
);
