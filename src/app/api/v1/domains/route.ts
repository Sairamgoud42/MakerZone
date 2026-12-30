// /api/v1/domains, the active business's custom domains (Task 12.4)
//   GET   { domains, limit } (business_admin.settings.view)
//   POST  { hostname } → 201 { id } (business_admin.settings.manage): waits
//         for the TXT record _makerzone-verify.<hostname> with the token shown.
//         The plan's custom_domains limit applies (402 QUOTA_EXCEEDED).
// The guard runs first; the database functions check again and audit.
import { serverEnv } from "@/lib/env/server";
import { publicEnv } from "@/lib/env/public";
import { parseJson, route } from "@/lib/http";
import { addDomainSchema } from "@/modules/tenants";
import {
  addCustomDomain,
  checkDomainSoon,
  getRequestContext,
  listCustomDomains,
  requireAccess,
} from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
    return listCustomDomains(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/domains" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const schema = addDomainSchema(publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN, {
      allowTest: serverEnv.NODE_ENV === "development",
    });
    const input = await parseJson(request, schema);
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.settings.manage",
      quota: { metric: "custom_domains" },
    });
    const id = await addCustomDomain(ctx.client, ctx.tenant.id, input.hostname);
    checkDomainSoon(id); // the record that points it here, from the hosting provider
    return Response.json({ id }, { status: 201 });
  },
  { name: "/api/v1/domains" },
);
