import "server-only";

import { AppError } from "@/lib/errors";
import { getAdminPageState, type AdminContext, type PlatformRole } from "@/modules/saas/server";

/**
 * For Server Actions on the admin host: the verified platform admin, or an
 * AppError runAction() turns into the standard result (never a redirect).
 */
export async function requireAdminAction(
  roles: readonly PlatformRole[] = ["super_admin", "support_admin"],
): Promise<AdminContext> {
  const state = await getAdminPageState();
  if (state.status === "signed_out") throw new AppError("UNAUTHENTICATED");
  if (state.status === "not_admin") throw new AppError("NOT_FOUND");
  if (state.status === "needs_mfa") throw new AppError("MFA_REQUIRED");
  if (!roles.includes(state.ctx.role)) throw new AppError("FORBIDDEN");
  return state.ctx;
}
