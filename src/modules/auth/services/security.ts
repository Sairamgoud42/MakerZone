/**
 * Account security (Task 11.9): a member's own recent sign-in activity, and
 * which members of a business use an authenticator app.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;

export const SIGN_IN_EVENTS = [
  "login",
  "login_failed",
  "login_locked",
  "logout_all",
  "mfa_verified",
  "mfa_failed",
  "mfa_enrolled",
  "mfa_removed",
  "password_changed",
] as const;
export type SignInEvent = (typeof SIGN_IN_EVENTS)[number];

export interface SignInActivity {
  event: SignInEvent;
  occurredAt: string;
  ip: string | null;
  userAgent: string | null;
}

const activitySchema = z.array(
  z.object({
    event: z.enum(SIGN_IN_EVENTS),
    occurred_at: z.string(),
    ip: z.string().nullable(),
    user_agent: z.string().nullable(),
  }),
);

/** The signed-in user's sign-ins, failed attempts and code checks of the last 30 days. */
export async function listSignInActivity(client: Client, limit = 20): Promise<SignInActivity[]> {
  const { data, error } = await client.rpc("my_sign_in_activity", { p_limit: limit });
  if (error) throw toAppErrorFromDatabase(error);
  const parsed = activitySchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", { cause: new Error("my_sign_in_activity: unexpected shape") });
  }
  return parsed.data.map((a) => ({
    event: a.event,
    occurredAt: a.occurred_at,
    ip: a.ip,
    userAgent: a.user_agent,
  }));
}

const memberSecuritySchema = z.array(z.object({ member_id: z.string(), mfa_enabled: z.boolean() }));

/** Member id → whether they use an authenticator app (business_admin.user.view). */
export async function listMemberSecurity(
  client: Client,
  tenantId: string,
): Promise<Map<string, boolean>> {
  const { data, error } = await client.rpc("member_security", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error);
  const parsed = memberSecuritySchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", { cause: new Error("member_security: unexpected shape") });
  }
  return new Map(parsed.data.map((m) => [m.member_id, m.mfa_enabled]));
}
