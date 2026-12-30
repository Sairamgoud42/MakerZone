// Not in a "use client" file: a server page would get an empty reference
// instead of the labels.
import type { FlagType } from "@/modules/saas";

export const FLAG_TYPE_LABEL: Record<FlagType, string> = {
  release: "Release",
  beta: "Beta",
  ops: "Operations",
  kill_switch: "Kill switch",
};

export type Role = "super_admin" | "support_admin";
export const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super Admin",
  support_admin: "Support Admin",
};
