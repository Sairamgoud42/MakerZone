/**
 * Platform users (FR-SA-10): the people who run MakerZone. Through admin_*
 * functions (Super Admin, reason required, audited, no changes to your own
 * access, the last Super Admin kept). MFA resets remove the authenticators
 * through the Supabase Auth admin API, after the database checked and
 * recorded the request.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { AddPlatformUserInput, UpdatePlatformUserInput } from "../validations";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ006: (e) => new AppError("CONFLICT", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
    // The deferred "keep a Super Admin" trigger, if the explicit check is ever bypassed.
    "23514": () =>
      new AppError("CONFLICT", {
        message: "The platform must keep at least one active Super Admin.",
      }),
  },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const listSchema = z.array(
  z
    .object({
      user_id: z.string(),
      email: z.string().nullable(),
      role: z.enum(["super_admin", "support_admin"]),
      is_active: z.boolean(),
      mfa_required: z.boolean(),
      mfa_enrolled: z.boolean(),
      last_sign_in_at: z.string().nullable(),
      created_at: z.string(),
      added_by_email: z.string().nullable(),
      deactivated_at: z.string().nullable(),
      is_me: z.boolean(),
    })
    .transform((u) => ({
      userId: u.user_id,
      email: u.email,
      role: u.role,
      isActive: u.is_active,
      mfaRequired: u.mfa_required,
      mfaEnrolled: u.mfa_enrolled,
      lastSignInAt: u.last_sign_in_at,
      createdAt: u.created_at,
      addedByEmail: u.added_by_email,
      deactivatedAt: u.deactivated_at,
      isMe: u.is_me,
    })),
);
export type PlatformUser = z.infer<typeof listSchema>[number];

export async function listPlatformUsers(client: Client): Promise<PlatformUser[]> {
  const { data, error } = await client.rpc("admin_list_platform_users");
  if (error) throw dbError(error);
  const parsed = listSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_list_platform_users returned an unexpected shape"),
    });
  }
  return parsed.data;
}

export async function addPlatformUser(
  client: Client,
  input: AddPlatformUserInput,
): Promise<string> {
  const { data, error } = await client.rpc("admin_add_platform_user", {
    p_email: input.email,
    p_role: input.role,
    p_reason: input.reason,
  });
  if (error) throw dbError(error);
  return data;
}

export async function updatePlatformUser(
  client: Client,
  userId: string,
  input: UpdatePlatformUserInput,
): Promise<void> {
  const { error } = await client.rpc("admin_update_platform_user", {
    p_user_id: userId,
    // null, not undefined: supabase-js drops undefined keys and PostgREST then finds no function.
    p_role: (input.role ?? null) as string,
    p_is_active: (input.isActive ?? null) as boolean,
    p_reason: input.reason,
  });
  if (error) throw dbError(error);
}

/**
 * Removes every authenticator of another platform admin (lost phone). They set
 * one up again at their next sign-in. Returns how many were removed.
 */
export async function resetPlatformUserMfa(
  client: Client,
  userId: string,
  reason: string,
): Promise<number> {
  // 1. The database checks (Super Admin, not yourself, an admin) and records it.
  const { error } = await client.rpc("admin_reset_platform_user_mfa", {
    p_user_id: userId,
    p_reason: reason,
  });
  if (error) throw dbError(error);

  // 2. Auth removes the factors.
  const mfa = getSupabaseAdminClient().auth.admin.mfa;
  const factors = await mfa.listFactors({ userId });
  if (factors.error) {
    throw new AppError("INTERNAL", {
      message: "Could not reset the authenticator.",
      cause: factors.error,
    });
  }
  for (const factor of factors.data.factors) {
    const removed = await mfa.deleteFactor({ id: factor.id, userId });
    if (removed.error) {
      throw new AppError("INTERNAL", {
        message: "Could not reset the authenticator.",
        cause: removed.error,
      });
    }
  }
  return factors.data.factors.length;
}
