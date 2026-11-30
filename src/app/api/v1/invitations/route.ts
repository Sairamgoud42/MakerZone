// /api/v1/invitations (§19.2), for the business in X-Tenant-Id.
//   GET   list (business_admin.user.view, via RLS)
//   POST  invite (business_admin.user.create, checked by create_invitation)
import { parseJson, route } from "@/lib/http";
import { requireTenantIdHeader } from "@/lib/http/tenant-header";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { createInvitationSchema } from "@/modules/tenants";
import { createInvitation, listInvitations } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const tenantId = requireTenantIdHeader(request);
    return { data: await listInvitations(client, tenantId) };
  },
  { name: "/api/v1/invitations" },
);

export const POST = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const tenantId = requireTenantIdHeader(request);
    const input = await parseJson(request, createInvitationSchema);
    return Response.json(await createInvitation(client, tenantId, input), { status: 201 });
  },
  { name: "/api/v1/invitations" },
);
