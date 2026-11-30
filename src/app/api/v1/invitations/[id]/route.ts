// DELETE /api/v1/invitations/{id}: revoke a pending invitation (business_admin.user.delete).
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { revokeInvitation } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const DELETE = route(
  async (request, context: RouteContext<"/api/v1/invitations/[id]">) => {
    const { client } = await createAuthenticatedClient(request);
    const { id } = await parseParams(context.params, paramsSchema);
    await revokeInvitation(client, id);
    return undefined;
  },
  { name: "/api/v1/invitations/[id]" },
);
