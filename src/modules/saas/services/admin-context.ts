/**
 * Platform admin access (§13.4 rule 8, §26.1): who may use the Super Admin
 * portal (admin.<platform>) and /api/v1/admin/*.
 *
 *   active platform admin  → else NOT_FOUND (the portal does not reveal itself)
 *   MFA passed (aal2)      → else MFA_REQUIRED
 *   role allowed           → else FORBIDDEN (e.g. support admins on billing)
 *
 * Platform admins do not bypass RLS: admin data comes from security-definer
 * functions that check app_private.is_platform_admin() (with aal2) again.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { requestMetaFromHeaders, type RequestMeta } from "@/lib/http/request-meta";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;

export const PLATFORM_ROLES = ["super_admin", "support_admin"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface AdminContext {
  userId: string;
  email: string | null;
  role: PlatformRole;
  client: Client;
  meta: RequestMeta;
}

const adminSchema = z.object({
  role: z.enum(PLATFORM_ROLES),
  mfa_required: z.boolean(),
  mfa_passed: z.boolean(),
});

/** The caller's platform admin record, or null when they are not an active admin. */
export async function loadPlatformAdmin(client: Client) {
  const { data, error } = await client.rpc("my_platform_admin");
  if (error) throw toAppErrorFromDatabase(error);
  if (data === null) return null;
  const admin = adminSchema.parse(data);
  return { role: admin.role, needsMfa: admin.mfa_required && !admin.mfa_passed };
}

function check(
  admin: Awaited<ReturnType<typeof loadPlatformAdmin>>,
  roles: readonly PlatformRole[] | undefined,
): PlatformRole {
  if (!admin) throw new AppError("NOT_FOUND");
  if (admin.needsMfa) throw new AppError("MFA_REQUIRED");
  if (roles && !roles.includes(admin.role)) throw new AppError("FORBIDDEN");
  return admin.role;
}

/** Route Handlers under /api/v1/admin: Bearer or cookie session, MFA passed. */
export async function getAdminContext(
  request: Request,
  { roles }: { roles?: readonly PlatformRole[] } = {},
): Promise<AdminContext> {
  const { client, userId, email } = await createAuthenticatedClient(request);
  const role = check(await loadPlatformAdmin(client), roles);
  return { userId, email, role, client, meta: requestMetaFromHeaders(request.headers) };
}

export type AdminPageState =
  | { status: "signed_out" }
  | { status: "not_admin" }
  | { status: "needs_mfa"; email: string | null }
  | { status: "ok"; ctx: AdminContext };

/** Pages and Server Actions on the admin host (cookie session). Never throws for access. */
export async function getAdminPageState(): Promise<AdminPageState> {
  const client = await createSupabaseServerClient();
  const { data } = await client.auth.getClaims();
  const userId = data?.claims.sub;
  if (!userId) return { status: "signed_out" };
  const email = typeof data.claims.email === "string" ? data.claims.email : null;

  const admin = await loadPlatformAdmin(client);
  if (!admin) return { status: "not_admin" };
  if (admin.needsMfa) return { status: "needs_mfa", email };
  return {
    status: "ok",
    ctx: {
      userId,
      email,
      role: admin.role,
      client,
      meta: requestMetaFromHeaders(await headers()),
    },
  };
}
