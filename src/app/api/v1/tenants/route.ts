// POST /api/v1/tenants (§19.2): creates a business for the signed-in user
// (provision_tenant, one transaction) and returns its id. The welcome
// notifications it queues are sent right after the response.
import { parseJson, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { dispatchSoon } from "@/modules/notifications/server";
import { provisionTenantSchema } from "@/modules/tenants";
import { provisionTenant } from "@/modules/tenants/server";

export const POST = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const input = await parseJson(request, provisionTenantSchema);
    const tenant = await provisionTenant(client, input);
    dispatchSoon(); // the welcome email and in-app notification
    return Response.json(tenant, { status: 201 });
  },
  { name: "/api/v1/tenants" },
);
