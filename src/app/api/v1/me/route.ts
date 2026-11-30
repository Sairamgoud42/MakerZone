// GET /api/v1/me (§19.2): the signed-in user, their workspaces (active
// memberships, with the branches they may use) and the active business and
// branch: X-Tenant-Id / X-Branch-Id if sent (must be usable), else the web
// cookies, else the first active workspace.
import { route } from "@/lib/http";
import { readTenantSelection } from "@/lib/http/tenant-context";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { getProfile } from "@/modules/auth/server";
import { loadWorkspaceContext } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const { client, userId, email } = await createAuthenticatedClient(request);
    const selection = readTenantSelection(request);
    const [profile, context] = await Promise.all([
      getProfile(client, userId),
      loadWorkspaceContext(client, selection),
    ]);
    return { user: { id: userId, email, ...profile }, ...context };
  },
  { name: "/api/v1/me" },
);
