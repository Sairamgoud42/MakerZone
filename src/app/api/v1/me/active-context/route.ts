// PUT /api/v1/me/active-context: switch the active business (and branch).
// Checked against the caller's memberships and branch scope; the web
// remembers the choice in httpOnly cookies. Mobile clients keep it themselves
// and send X-Tenant-Id / X-Branch-Id.
import { parseJson, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { switchContextSchema } from "@/modules/tenants";
import { switchActiveContext, writeActiveContextCookies } from "@/modules/tenants/server";

export const PUT = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const input = await parseJson(request, switchContextSchema);
    const active = await switchActiveContext(client, input);
    await writeActiveContextCookies(active);
    return { active };
  },
  { name: "/api/v1/me/active-context" },
);
