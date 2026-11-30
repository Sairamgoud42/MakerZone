// POST /api/v1/invitations/preview { token }: business, inviter and status for
// the accept page. No session needed: holding the token is the proof.
// The token is sent in the body, never in the URL (URLs end up in logs).
import { parseJson, route } from "@/lib/http";
import { createSupabaseClientForRequest } from "@/lib/supabase/request";
import { invitationTokenSchema } from "@/modules/tenants";
import { previewInvitation } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const { token } = await parseJson(request, invitationTokenSchema);
    const client = await createSupabaseClientForRequest(request);
    return Response.json(await previewInvitation(client, token), {
      headers: { "cache-control": "no-store" },
    });
  },
  { name: "/api/v1/invitations/preview" },
);
