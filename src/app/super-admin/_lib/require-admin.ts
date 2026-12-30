import "server-only";

import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { getAdminPageState, type AdminContext } from "@/modules/saas/server";

/**
 * For admin pages: the verified platform admin, or the way there. Signed out
 * → sign in; not a platform admin → 404 (the portal does not reveal itself);
 * MFA not passed → /mfa. Call inside <Suspense> (reads the session).
 * Checked once per request: a page's header and body share it.
 */
export const requireAdminPage = cache(async (): Promise<AdminContext> => {
  const state = await getAdminPageState();
  if (state.status === "signed_out") redirect("/login?next=/");
  if (state.status === "not_admin") notFound();
  if (state.status === "needs_mfa") redirect("/mfa");
  return state.ctx;
});
