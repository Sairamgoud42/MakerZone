// /api/v1/branding, the active business's branding (FR-BA-03)
//   GET    app name, colours, theme, email sender name, invoice footer, and the
//          logo / favicon with signed URLs (business_admin.settings.view)
//   PATCH  the text and colour fields (business_admin.settings.update)
// Logo and favicon: PUT / DELETE /api/v1/branding/{logo|favicon}.
// The guard runs first; update_tenant_branding checks again and audits.
import { parseJson, route } from "@/lib/http";
import { brandingSettingsSchema } from "@/modules/tenants";
import {
  getBranding,
  getRequestContext,
  invalidateHostCache,
  requireAccess,
  updateBrandingSettings,
} from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
    return getBranding(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/branding" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, brandingSettingsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await updateBrandingSettings(ctx.client, ctx.tenant.id, input);
    invalidateHostCache(); // the public site uses the brand colour
    return getBranding(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/branding" },
);
