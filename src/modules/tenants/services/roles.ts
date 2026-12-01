/**
 * Roles (FR-BA-07) and a member's access (FR-BA-06): list_roles and
 * update_member_access, which check permission, stop privilege escalation
 * (never Owner, nothing the caller does not hold) and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { MemberAccessInput } from "../members";

type Client = SupabaseClient<Database>;

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isLocked: boolean;
  memberCount: number;
  permissions: { key: string; scope: "all" | "own" }[];
}

const roleSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  is_system: z.boolean(),
  is_locked: z.boolean(),
  member_count: z.number(),
  permissions: z.array(z.object({ key: z.string(), scope: z.enum(["all", "own"]) })),
});

const issue = (path: string, message: string) => ({ path, message });

const ACCESS_ERRORS: DatabaseErrorOptions = {
  codes: {
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: e.message.includes("do not hold")
          ? "You can't give someone permissions you don't have yourself."
          : "You don't have permission to do this.",
        cause: e,
      }),
    "23503": (e) =>
      new AppError("VALIDATION_FAILED", {
        message: "A chosen role or branch no longer exists. Reload and try again.",
        cause: e,
      }),
    P0002: () => new AppError("NOT_FOUND", { message: "Member not found." }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ007: (e) =>
      new AppError("VALIDATION_FAILED", {
        message: "The Owner role can't be given. Ownership is transferred instead.",
        details: { issues: [issue("roleIds", "The Owner role can't be given.")] },
        cause: e,
      }),
    MZ011: (e) =>
      new AppError("VALIDATION_FAILED", {
        details: {
          issues: [
            e.message.includes("role")
              ? issue("roleIds", "Choose at least one role.")
              : issue("branchIds", "Choose all branches or at least one branch."),
          ],
        },
        cause: e,
      }),
    MZ015: (e) =>
      new AppError("CONFLICT", {
        message: e.message.includes("owner")
          ? "The owner's access can't be changed."
          : e.message.includes("your own")
            ? "You can't change your own access."
            : "This member can't be changed.",
        cause: e,
      }),
  },
};

export async function listRoles(client: Client, tenantId: string): Promise<Role[]> {
  const { data, error } = await client.rpc("list_roles", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error, ACCESS_ERRORS);
  const parsed = z.array(roleSchema).safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("list_roles returned an unexpected shape"),
    });
  }
  return parsed.data.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    isSystem: r.is_system,
    isLocked: r.is_locked,
    memberCount: r.member_count,
    permissions: r.permissions,
  }));
}

/** Replaces a member's roles and branch scope. */
export async function updateMemberAccess(
  client: Client,
  memberId: string,
  input: MemberAccessInput,
): Promise<void> {
  const { error } = await client.rpc("update_member_access", {
    p_member_id: memberId,
    p_role_ids: input.roleIds,
    p_all_branches: input.allBranches,
    p_branch_ids: input.allBranches ? [] : input.branchIds,
  });
  if (error) throw toAppErrorFromDatabase(error, ACCESS_ERRORS);
}
