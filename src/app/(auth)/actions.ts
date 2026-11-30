"use server";

// Server Actions behind the auth forms. Same schemas and services as the
// /api/v1/auth routes (§11.2 rule 2); runAction() gives them the same error model.
import { redirect } from "next/navigation";

import { publicEnv } from "@/lib/env/public";
import { runAction, safeNextPath, type ActionResult } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
} from "@/modules/auth";
import {
  requestPasswordReset,
  signIn,
  signUp,
  updatePassword,
  type SignUpResult,
} from "@/modules/auth/server";

export async function loginAction(values: unknown, next?: string): Promise<ActionResult> {
  const result = await runAction("auth.login", async () => {
    const input = signInSchema.parse(values);
    await signIn(await createSupabaseServerClient(), input);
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

export async function forgotPasswordAction(values: unknown): Promise<ActionResult> {
  return runAction("auth.password_forgot", async () => {
    const input = forgotPasswordSchema.parse(values);
    await requestPasswordReset(await createSupabaseServerClient(), input, {
      redirectTo: `${publicEnv.NEXT_PUBLIC_APP_URL}/auth/confirm?next=/reset-password`,
    });
    return undefined;
  });
}

export async function resetPasswordAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("auth.password_reset", async () => {
    const input = resetPasswordSchema.parse(values);
    await updatePassword(await createSupabaseServerClient(), input);
    return undefined;
  });
  if (result.ok) redirect("/?password=updated");
  return result;
}
