// /api/v1/business, the active business's profile and settings
//   GET    profile + settings (business_admin.settings.view)
//   PATCH  profile fields (business_admin.settings.update; FR-BA-02)
// The guard runs first; update_tenant_profile checks again and audits.
import { parseJson, route } from "@/lib/http";
import { businessProfileSchema } from "@/modules/tenants";
import {
  getBusinessSettings,
  getRequestContext,
  invalidateHostCache,
  requireAccess,
  updateBusinessProfile,
} from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
    return getBusinessSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/business" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, businessProfileSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await updateBusinessProfile(ctx.client, ctx.tenant.id, input);
    invalidateHostCache(); // the public site shows the business name
    return getBusinessSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/business" },
);
