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

export const listMembersQuerySchema = z.object({
  includeRemoved: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
