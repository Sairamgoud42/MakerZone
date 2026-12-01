// /api/v1/business/settings, the active business's settings (FR-BA-11)
//   PATCH  time zone, currency, language, date format, week start, financial
//          year, tax mode, invoice numbering, booking rules
//          (business_admin.settings.update)
// The guard runs first; update_tenant_settings checks again and audits.
import { parseJson, route } from "@/lib/http";
import { businessSettingsSchema } from "@/modules/tenants";
import {
  getBusinessSettings,
  getRequestContext,
  requireAccess,
  updateBusinessSettings,
} from "@/modules/tenants/server";

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, businessSettingsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await updateBusinessSettings(ctx.client, ctx.tenant.id, input);
    return getBusinessSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/business/settings" },
);
