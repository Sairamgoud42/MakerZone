// GET /api/v1/me/context (§19.2): what the caller can do in the active business
// (X-Tenant-Id / X-Branch-Id, else the web cookies): permissions, subscription
// (with the status that applies now), entitlements, enabled modules, feature
// flags and usage. Clients use it to show or hide features; the server still
// checks every action.
import { route } from "@/lib/http";
import { effectiveSubscriptionStatus } from "@/modules/tenants";
import { getRequestContext } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    return {
      tenant: ctx.tenant,
      branchId: ctx.branchId,
      membership: ctx.membership,
      permissions: [...ctx.permissions].sort(),
      subscription: ctx.subscription && {
        ...ctx.subscription,
        effectiveStatus: effectiveSubscriptionStatus(ctx.subscription),
      },
      entitlements: ctx.entitlements,
      enabledModules: [...ctx.enabledModules].sort(),
      flags: ctx.flags,
      usage: ctx.usage,
    };
  },
  { name: "/api/v1/me/context" },
);
