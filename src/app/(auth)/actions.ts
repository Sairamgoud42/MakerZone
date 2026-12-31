"use server";

// Server Actions behind the auth forms. Same schemas and services as the
// /api/v1/auth routes (§11.2 rule 2); runAction() gives them the same error model.
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import { runAction, safeNextPath, type ActionResult } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  totpCodeSchema,
} from "@/modules/auth";
import {
  getMfaStatus,
  needsMfaCode,
  requestPasswordReset,
  signIn,
  signOut,
  signUp,
  updatePassword,
  verifyTotp,
  type SignOutScope,
  type SignUpResult,
} from "@/modules/auth/server";
import { slugSchema } from "@/modules/tenants";
import { preferWorkspace } from "@/modules/tenants/server";

import { brandedBusiness } from "./branded-business";

type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const meta = async () => requestMetaFromHeaders(await headers());

/**
 * After a business's team sign-in (Task 12.5): opens that business. The user
 * is signed in either way; it just doesn't open first.
 */
async function openBusiness(client: SupabaseServerClient, business: string | undefined) {
  const site = await brandedBusiness(business);
  if (!site) return;
  await preferWorkspace(client, site.tenantId).catch((err: unknown) =>
    logger.warn("team sign-in: business not opened", { tenant_id: site.tenantId, err }),
  );
}

/** `business`: from a business's team sign-in (Task 12.5), which then opens. */
export async function loginAction(
  values: unknown,
  next?: string,
  business?: string,
): Promise<ActionResult> {
  const result = await runAction("auth.login", async () => {
    const input = signInSchema.parse(values);
    const client = await createSupabaseServerClient();
    await signIn(client, input, await meta());
    // With an authenticator, the code comes next (Task 11.9); the business
    // opens after it, once the workspace can be read.
    const needsCode = needsMfaCode(await getMfaStatus(client));
    if (!needsCode) await openBusiness(client, business);
    return needsCode;
  });
  if (!result.ok) return result;
  const target = safeNextPath(next);
  if (!result.data) redirect(target);
  const slug = slugSchema.safeParse(business);
  redirect(
    `/login/mfa?next=${encodeURIComponent(target)}${slug.success ? `&business=${slug.data}` : ""}`,
  );
}

/** The authenticator code after the password (Task 11.9); then on to `next`. */
export async function verifyLoginCodeAction(
  values: unknown,
  next?: string,
  business?: string,
): Promise<ActionResult> {
  const result = await runAction("auth.mfa.verify", async () => {
    const input = totpCodeSchema.parse(values);
    const client = await createSupabaseServerClient();
    const { data } = await client.auth.getClaims();
    if (!data?.claims.sub) throw new AppError("UNAUTHENTICATED");
    const email = typeof data.claims.email === "string" ? data.claims.email : undefined;
    await verifyTotp(client, input, { userId: data.claims.sub, email }, await meta());
    await openBusiness(client, business);
    return undefined;
  });
  if (result.ok) redirect(safeNextPath(next));
  return result;
}

export async function signUpAction(values: unknown): Promise<ActionResult<SignUpResult>> {
  const result = await runAction("auth.signup", async () => {
    const input = signUpSchema.parse(values);
    return signUp(await createSupabaseServerClient(), input, {
      emailRedirectTo: `${publicEnv.NEXT_PUBLIC_APP_URL}/auth/confirm?next=/`,
    });
  });
  if (result.ok && result.data.status === "signed_in") redirect("/");
  return result;
}

/**
 * `business`: from a business's team sign-in (Task 12.5). It rides in the
 * link, and the Send Email Hook brands the email with it when the address
 * belongs to that business's team.
 */
export async function forgotPasswordAction(
  values: unknown,
  business?: string,
): Promise<ActionResult> {
  return runAction("auth.password_forgot", async () => {
    const input = forgotPasswordSchema.parse(values);
    // A slug is lowercase letters, digits and hyphens: nothing to encode.
    const slug = slugSchema.safeParse(business);
    const redirectTo = `${publicEnv.NEXT_PUBLIC_APP_URL}/auth/confirm?next=/reset-password${
      slug.success ? `&business=${slug.data}` : ""
    }`;
    await requestPasswordReset(
      await createSupabaseServerClient(),
      input,
      { redirectTo },
      await meta(),
    );
    return undefined;
  });
}

export async function resetPasswordAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("auth.password_reset", async () => {
    const input = resetPasswordSchema.parse(values);
    await updatePassword(await createSupabaseServerClient(), input, await meta());
    return undefined;
  });
  if (result.ok) redirect("/?password=updated");
  return result;
}

async function logout(scope: SignOutScope): Promise<ActionResult> {
  const result = await runAction(
    scope === "global" ? "auth.logout_all" : "auth.logout",
    async () => {
      await signOut(await createSupabaseServerClient(), scope, await meta());
      return undefined;
    },
  );
  if (result.ok) redirect("/login");
  return result;
}

/** Signs out on this device. */
export async function logoutAction(): Promise<ActionResult> {
  return logout("local");
}

/** Signs out on every device (revokes all refresh tokens). */
export async function logoutAllAction(): Promise<ActionResult> {
  return logout("global");
}

// <form action={…}> variants: forms expect actions that return nothing.
// On success they redirect; an error is logged by runAction.
export async function signOutFormAction(): Promise<void> {
  await logout("local");
}

export async function signOutAllFormAction(): Promise<void> {
  await logout("global");
}
