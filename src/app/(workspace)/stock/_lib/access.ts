import "server-only";

import type { RequestContext } from "@/modules/tenants/server";

/** Why an Inventory page can't be used by them, or null when it can. */
export function inventoryUnavailable(ctx: RequestContext, permission: string): string | null {
  if (!ctx.entitlements.inventory) return "Your plan doesn't include Inventory Management.";
  if (!ctx.enabledModules.has("inventory")) {
    return "Inventory Management is turned off for this business. Turn it on in Settings → Modules.";
  }
  if (!ctx.permissions.has(permission)) return "You don't have access to this page.";
  return null;
}

/** Whether they may do `permission` at a branch (its warehouses and their stock). */
export function canAtBranch(ctx: RequestContext, permission: string, branchId: string): boolean {
  return (
    ctx.tenant.status === "active" &&
    ctx.permissions.has(permission) &&
    (ctx.membership.allBranches || ctx.membership.branchIds.includes(branchId))
  );
}

/** "12 Jan 2027, 10:30 am" in the business's time zone. */
export function dateTimeFormatter(timeZone: string): (iso: string) => string {
  const format = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return (iso) => format.format(new Date(iso));
}
