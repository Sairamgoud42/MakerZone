// /api/v1/invitations (§19.2), for the active business (X-Tenant-Id or the web cookie).
//   GET   list (business_admin.user.view)
//   POST  invite (business_admin.user.create; the users limit counts active members)
// The guard runs first; create_invitation and RLS check again in the database.
import { parseJson, route } from "@/lib/http";
import { createInvitationSchema } from "@/modules/tenants";
import {
  createInvitation,
  getRequestContext,
  listInvitations,
  requireAccess,
} from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.user.view" });
    return { data: await listInvitations(ctx.client, ctx.tenant.id) };
  },
  { name: "/api/v1/invitations" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, createInvitationSchema);
    const { warnings } = requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.user.create",
      quota: { metric: "users" },
    });
    const invitation = await createInvitation(ctx.client, ctx.tenant.id, input);
    return Response.json({ ...invitation, warnings }, { status: 201 });
  },
  { name: "/api/v1/invitations" },
);
