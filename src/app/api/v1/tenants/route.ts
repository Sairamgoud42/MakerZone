// POST /api/v1/tenants (§19.2): creates a business for the signed-in user
// (provision_tenant, one transaction) and returns its id.
import { parseJson, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { provisionTenantSchema } from "@/modules/tenants";
import { provisionTenant } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const input = await parseJson(request, provisionTenantSchema);
    const tenant = await provisionTenant(client, input);
    return Response.json(tenant, { status: 201 });
  },
  { name: "/api/v1/tenants" },
);
