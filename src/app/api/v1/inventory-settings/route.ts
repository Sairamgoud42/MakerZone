// /api/v1/inventory-settings (FR-INV-13)
//   GET    { allowNegativeStock } (inventory.stock.view)
//   PATCH  { allowNegativeStock } whether stock may go below zero; turning it
//          off leaves stock already below zero as it is
//          (business_admin.settings.update; all branches)
import { parseJson, route } from "@/lib/http";
import { inventorySettingsSchema } from "@/modules/inventory";
import { getInventorySettings, updateInventorySettings } from "@/modules/inventory/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "inventory", permission: "inventory.stock.view" });
    return getInventorySettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/inventory-settings" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, inventorySettingsSchema);
    requireAccess(ctx, { module: "inventory", permission: "business_admin.settings.update" });
    await updateInventorySettings(ctx.client, ctx.tenant.id, input);
    return getInventorySettings(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/inventory-settings" },
);
