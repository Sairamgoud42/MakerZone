import "server-only";

import { redirect } from "next/navigation";

import { isAppError } from "@/lib/errors";
import { getActionContext, type RequestContext } from "@/modules/tenants/server";

/**
 * For workspace pages: the signed-in member's request context (active business
 * and branch, permissions, entitlements). Signed out → sign in and come back;
 * no business yet → onboarding. Call inside <Suspense> (reads the session).
 */
export async function requireWorkspacePage(path: string): Promise<RequestContext> {
  try {
    return await getActionContext();
  } catch (error) {
    if (isAppError(error) && error.code === "UNAUTHENTICATED") {
      redirect(`/login?next=${encodeURIComponent(path)}`);
    }
    if (isAppError(error) && error.code === "NOT_A_MEMBER") redirect("/onboarding");
    throw error;
  }
}
