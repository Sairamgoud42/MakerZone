/**
 * Member schemas (FR-BA-06), shared by the users page, its Server Actions and
 * /api/v1/members. Client-safe.
 */
import { z } from "zod";

/** What a member's access can be set to: deactivated (suspended) or active. */
export const MEMBER_STATUSES = ["active", "suspended"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const memberStatusSchema = z.object({
  status: z.enum(MEMBER_STATUSES, { error: "Choose active or suspended." }),
});
export type MemberStatusInput = z.infer<typeof memberStatusSchema>;

/** A member's roles and branch scope (same rules as an invitation). */
export const memberAccessSchema = z
  .object({
    roleIds: z.array(z.uuid()).min(1, { error: "Choose at least one role." }),
    allBranches: z.boolean(),
    branchIds: z.array(z.uuid()).default([]),
  })
  .refine((v) => v.allBranches || v.branchIds.length > 0, {
    path: ["branchIds"],
    error: "Choose all branches or at least one branch.",
  });
export type MemberAccessInput = z.infer<typeof memberAccessSchema>;

export const listMembersQuerySchema = z.object({
  includeRemoved: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
