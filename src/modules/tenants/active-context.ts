/**
 * The active business and branch (§3.3 switchers, §13.2). Client-safe.
 *
 * The client picks; resolveActiveContext() checks the pick against the
 * user's workspaces (from my_workspaces(), i.e. active memberships only).
 */
import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { TenantSelection } from "@/lib/http/tenant-context";

export interface WorkspaceBranch {
  id: string;
  name: string;
  code: string;
  isDefault: boolean;
}

export interface Workspace {
  tenantId: string;
  membershipId: string;
  slug: string;
  displayName: string;
  businessType: string;
  /** "suspended" businesses are listed but cannot be opened. */
  tenantStatus: "active" | "suspended";
  isOwner: boolean;
  allBranches: boolean;
  roles: string[];
  /** Active branches this member may work in, the default branch first. */
  branches: WorkspaceBranch[];
}

export interface ActiveContext {
  tenantId: string;
  /** null when the member has no active branch to work in. */
  branchId: string | null;
}

/** Body of PUT /api/v1/me/active-context and the switcher action. */
export const switchContextSchema = z.object({
  tenantId: z.uuid({ error: "Choose a business." }),
  branchId: z.uuid({ error: "Choose a branch." }).nullish(),
});
export type SwitchContextInput = z.infer<typeof switchContextSchema>;

/**
 * Picks the active business and branch.
 *
 * Explicit selections (headers, a switch request) must be usable: an unknown
 * business is NOT_A_MEMBER, a suspended business or a branch outside the
 * member's scope is FORBIDDEN. Remembered selections (cookies) that no longer
 * apply fall back instead. Without a usable business the first active
 * workspace is used; without a branch, the default branch (or the first one
 * the member has). Returns null when the user has no active workspace.
 */
export function resolveActiveContext(
  workspaces: readonly Workspace[],
  selection: TenantSelection,
): ActiveContext | null {
  let workspace: Workspace | undefined;
  let requestedBranch: string | null = null;

  if (selection.tenantId) {
    const found = workspaces.find((w) => w.tenantId === selection.tenantId);
    if (selection.explicit && !found) throw new AppError("NOT_A_MEMBER");
    if (selection.explicit && found?.tenantStatus !== "active") {
      throw new AppError("FORBIDDEN", { message: "This business is suspended." });
    }
    if (found?.tenantStatus === "active") {
      workspace = found;
      requestedBranch = selection.branchId;
    }
  }

  workspace ??= workspaces.find((w) => w.tenantStatus === "active");
  if (!workspace) return null;

  let branch = requestedBranch
    ? workspace.branches.find((b) => b.id === requestedBranch)
    : undefined;
  if (requestedBranch && !branch && selection.explicit) {
    throw new AppError("FORBIDDEN", { message: "You do not have access to this branch." });
  }
  branch ??= workspace.branches.find((b) => b.isDefault) ?? workspace.branches[0];

  return { tenantId: workspace.tenantId, branchId: branch?.id ?? null };
}
