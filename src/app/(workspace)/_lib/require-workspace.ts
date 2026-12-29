import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { isAppError } from "@/lib/errors";
import { getActionContext, type RequestContext } from "@/modules/tenants/server";

/**
 * The signed-in member's request context, loaded once per request: the
 * layout's navigation and usage banner and the page share it.
 */
export const getWorkspaceContext = cache(() => getActionContext());

/**
 * For workspace pages: the signed-in member's request context (active business
 * and branch, permissions, entitlements). Signed out → sign in and come back;
 * no business yet → onboarding. Call inside <Suspense> (reads the session).
 */
export async function requireWorkspacePage(path: string): Promise<RequestContext> {
  try {
    return await getWorkspaceContext();
  } catch (error) {
    if (isAppError(error) && error.code === "UNAUTHENTICATED") {
      redirect(`/login?next=${encodeURIComponent(path)}`);
    }
    // An authenticator is set up but this session hasn't given its code (Task 11.9).
    if (isAppError(error) && error.code === "MFA_REQUIRED") {
      redirect(`/login/mfa?next=${encodeURIComponent(path)}`);
    }
    if (isAppError(error) && error.code === "NOT_A_MEMBER") redirect("/onboarding");
    throw error;
  }
}
