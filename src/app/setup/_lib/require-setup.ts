import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { requireWorkspacePage } from "@/app/(workspace)/_lib/require-workspace";
import type { OnboardingProgress } from "@/modules/tenants";
import { getOnboardingProgress, type RequestContext } from "@/modules/tenants/server";

/** Who runs the setup wizard: the owner and anyone else who may change settings. */
export const SETUP_PERMISSION = "business_admin.settings.update";

export interface SetupState {
  ctx: RequestContext;
  progress: OnboardingProgress;
}

/**
 * For setup wizard pages: the member's context and onboarding progress.
 * Signed out → sign in (and back to /setup, which picks the next step); no
 * business → /onboarding; not allowed to change settings, or the business is
 * not active → the dashboard. Call inside <Suspense>. Cached per request (the
 * layout and the page both need it).
 */
export const requireSetupPage = cache(async (): Promise<SetupState> => {
  const ctx = await requireWorkspacePage("/setup");
  if (ctx.tenant.status !== "active" || !ctx.permissions.has(SETUP_PERMISSION)) {
    redirect("/dashboard");
  }
  return { ctx, progress: await getOnboardingProgress(ctx.client, ctx.tenant.id) };
});
