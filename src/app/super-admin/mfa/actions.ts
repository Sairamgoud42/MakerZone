"use server";

// Authenticator (TOTP) setup and verification for platform admins. On success
// the session cookies are upgraded to aal2 and the admin goes to the dashboard.
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { totpCodeSchema } from "@/modules/auth";
import { startTotpEnrollment, verifyTotp, type TotpEnrollment } from "@/modules/auth/server";
import { getAdminPageState } from "@/modules/saas/server";

/** Platform admins only (MFA not passed yet is fine: that is what this is for). */
async function requireAdminSession() {
  const state = await getAdminPageState();
  if (state.status === "signed_out") throw new AppError("UNAUTHENTICATED");
  if (state.status === "not_admin") throw new AppError("NOT_FOUND");
  const client = await createSupabaseServerClient();
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) throw new AppError("UNAUTHENTICATED");
  const email = typeof data.claims.email === "string" ? data.claims.email : undefined;
  return { client, userId: data.claims.sub, email };
}

export async function startEnrollmentAction(): Promise<ActionResult<TotpEnrollment>> {
  return runAction("admin.mfa.enroll", async () => {
    const { client } = await requireAdminSession();
    return startTotpEnrollment(client);
  });
}

export async function verifyCodeAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("admin.mfa.verify", async () => {
    const input = totpCodeSchema.parse(values);
    const { client, userId, email } = await requireAdminSession();
    await verifyTotp(client, input, { userId, email }, requestMetaFromHeaders(await headers()));
    return undefined;
  });
  if (result.ok) redirect("/");
  return result;
}
