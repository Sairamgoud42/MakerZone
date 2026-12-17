import { isAppError } from "@/lib/errors";
import { effectiveSubscriptionStatus, limitAlerts } from "@/modules/tenants";

import { getWorkspaceContext } from "../_lib/require-workspace";
import { UsageBannerView } from "./usage-banner-view";

/** Statuses in which the business can still add things, so limits matter. */
const ADDING = new Set(["trialing", "active", "past_due", "grace"]);

/**
 * The usage banner above every workspace page, for members who can see the
 * plan: computed live from the request's usage and limits, so it appears the
 * moment a limit is reached (the hourly job only decides when to email).
 * Reads the session, so it streams inside <Suspense>.
 */
export async function UsageBanner() {
  let ctx;
  try {
    ctx = await getWorkspaceContext();
  } catch (error) {
    if (isAppError(error) && !error.isServerError) return null;
    throw error;
  }
  if (
    ctx.tenant.status !== "active" ||
    !ctx.permissions.has("business_admin.subscription.view") ||
    !ADDING.has(effectiveSubscriptionStatus(ctx.subscription) ?? "")
  ) {
    return null;
  }
  return (
    <UsageBannerView
      alerts={limitAlerts(ctx)}
      canManage={ctx.permissions.has("business_admin.subscription.manage")}
    />
  );
}
