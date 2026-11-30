// POST /api/v1/invitations/accept { token } (§19.2): the signed-in user joins
// the business. The signed-in email must match the invitation.
// (§19 lists /invitations/{token}/accept; the token moved to the body so it
// never appears in URLs or logs.)
import { parseJson, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { invitationTokenSchema } from "@/modules/tenants";
import { acceptInvitation } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const { token } = await parseJson(request, invitationTokenSchema);
    return acceptInvitation(client, token);
  },
  { name: "/api/v1/invitations/accept" },
);
