// PUT /api/v1/domains/primary { domainId } → 204 (Task 12.4,
// business_admin.settings.manage): the site's main address. Visitors to the
// business's other addresses are sent there. A working (active) domain only
// (409 CONFLICT); null makes the free MakerZone address the main one again.
import { parseJson, route } from "@/lib/http";
import { primaryDomainSchema } from "@/modules/tenants";
import {
  getRequestContext,
  invalidateHostCache,
  requireAccess,
  setPrimaryDomain,
} from "@/modules/tenants/server";

export const PUT = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, primaryDomainSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.manage" });
    await setPrimaryDomain(ctx.client, ctx.tenant.id, input.domainId);
    invalidateHostCache();
    return new Response(null, { status: 204 });
  },
  { name: "/api/v1/domains/primary" },
);
