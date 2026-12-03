// /api/v1/discount-settings (FR-CORE-09)
//   GET    { discountApprovalPercent } (any member: the billing screen needs it)
//   PATCH  { discountApprovalPercent: number | null } bills discounted by more
//          than this need approval; null: no limit
//          (business_admin.settings.update; all branches)
import { parseJson, route } from "@/lib/http";
import { discountSettingsSchema } from "@/modules/core";
import { getDiscountSettings, updateDiscountSettings } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    return getDiscountSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/discount-settings" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, discountSettingsSchema);
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.update" });
    await updateDiscountSettings(ctx.client, ctx.tenant.id, input);
    return getDiscountSettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/discount-settings" },
);
