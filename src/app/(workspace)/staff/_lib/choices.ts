import "server-only";

import { isAppError } from "@/lib/errors";
import { listBranches, listMembers, type RequestContext } from "@/modules/tenants/server";

import type { BranchChoice, LoginChoice } from "../staff-form";

/** Active branches, marked with whether the editor may assign staff there. */
export async function branchChoices(ctx: RequestContext): Promise<BranchChoice[]> {
  const branches = await listBranches(ctx.client, ctx.tenant.id);
  return branches.map((b) => ({
    id: b.id,
    name: b.name,
    allowed: ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id),
  }));
}

/** Team members a profile may link to; null when the editor can't see users. */
export async function loginChoices(
  ctx: RequestContext,
  current: string | null = null,
): Promise<LoginChoice[] | null> {
  if (!ctx.permissions.has("business_admin.user.view")) return null;
  try {
    const members = await listMembers(ctx.client, ctx.tenant.id);
    return members
      .filter((m) => m.status === "active" || m.id === current)
      .map((m) => ({ id: m.id, label: m.fullName ? `${m.fullName} (${m.email})` : m.email }));
  } catch (error) {
    if (isAppError(error) && error.code === "FORBIDDEN") return null;
    throw error;
  }
}
