// /api/v1/tax/settings (§8.H)
//   GET    taxMode, taxRounding (line / invoice), roundOffTotal (business_admin.settings.view)
//   PATCH  any of them (business_admin.settings.update; all branches)
import { parseJson, route } from "@/lib/http";
import { taxSettingsSchema } from "@/modules/core";
import { getTaxSettings, updateTaxSettings } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
    return getTaxSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/tax/settings" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, taxSettingsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await updateTaxSettings(ctx.client, ctx.tenant.id, input);
    return getTaxSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/tax/settings" },
);
