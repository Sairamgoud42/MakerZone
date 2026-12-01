/**
 * Members of a business (FR-BA-06): list them with name, email, roles and
 * branch scope, and deactivate / reactivate them. Through list_members and
 * set_member_status, which check permission (and the plan's user limit) and
 * audit. Invitations are in ./invitations.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { MemberStatus } from "../members";

type Client = SupabaseClient<Database>;

export interface Member {
  id: string;
  userId: string;
  email: string;
  fullName: string | null;
  status: MemberStatus | "removed";
  isOwner: boolean;
  allBranches: boolean;
  branchIds: string[];
  roles: { id: string; key: string; name: string }[];
  joinedAt: string | null;
  lastSignInAt: string | null;
  isSelf: boolean;
}

const memberSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  email: z.string(),
  full_name: z.string().nullable(),
  status: z.enum(["active", "suspended", "removed"]),
  is_owner: z.boolean(),
  all_branches: z.boolean(),
  branch_ids: z.array(z.string()),
  roles: z.array(z.object({ id: z.string(), key: z.string(), name: z.string() })),
  joined_at: z.string().nullable(),
  last_sign_in_at: z.string().nullable(),
  is_self: z.boolean(),
});

const MEMBER_ERRORS: DatabaseErrorOptions = {
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message, cause: e }),
    P0002: () => new AppError("NOT_FOUND", { message: "Member not found." }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ015: (e) =>
      new AppError("CONFLICT", {
        message: e.message.includes("owner")
          ? "The owner cannot be deactivated."
          : e.message.includes("yourself")
            ? "You cannot deactivate yourself."
            : "This member cannot be changed.",
        cause: e,
      }),
    MZ016: (e) => {
      const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
      return new AppError("QUOTA_EXCEEDED", {
        message: Number.isFinite(limit)
          ? `Your plan allows ${limit} active ${limit === 1 ? "user" : "users"}. Upgrade, or deactivate someone first.`
          : "Your plan's user limit is reached. Upgrade, or deactivate someone first.",
        details: { metric: "users", ...(Number.isFinite(limit) ? { limit } : {}) },
        cause: e,
      });
    },
  },
};

export async function listMembers(
  client: Client,
  tenantId: string,
  { includeRemoved = false }: { includeRemoved?: boolean } = {},
): Promise<Member[]> {
  const { data, error } = await client.rpc("list_members", {
    p_tenant_id: tenantId,
    p_include_removed: includeRemoved,
  });
  if (error) throw toAppErrorFromDatabase(error, MEMBER_ERRORS);
  const parsed = z.array(memberSchema).safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("list_members returned an unexpected shape"),
    });
  }
  return parsed.data.map((m) => ({
    id: m.id,
    userId: m.user_id,
    email: m.email,
    fullName: m.full_name,
    status: m.status,
    isOwner: m.is_owner,
    allBranches: m.all_branches,
    branchIds: m.branch_ids,
    roles: m.roles,
    joinedAt: m.joined_at,
    lastSignInAt: m.last_sign_in_at,
    isSelf: m.is_self,
  }));
}

/** Deactivate ("suspended") or reactivate ("active") a member. */
export async function setMemberStatus(
  client: Client,
  memberId: string,
  status: MemberStatus,
): Promise<void> {
  const { error } = await client.rpc("set_member_status", {
    p_member_id: memberId,
    p_status: status,
  });
  if (error) throw toAppErrorFromDatabase(error, MEMBER_ERRORS);
}
