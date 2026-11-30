// POST /api/v1/invitations/{id}/resend: new link, old one stops working
// (business_admin.user.create; at most once a minute).
import { z } from "zod";

import { parseParams, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { resendInvitation } from "@/modules/tenants/server";

const paramsSchema = z.object({ id: z.uuid() });

export const POST = route(
  async (request, context: RouteContext<"/api/v1/invitations/[id]/resend">) => {
    const { client } = await createAuthenticatedClient(request);
    const { id } = await parseParams(context.params, paramsSchema);
    return resendInvitation(client, id);
  },
  { name: "/api/v1/invitations/[id]/resend" },
);
