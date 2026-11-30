/**
 * Auth use cases (§19.1 Auth & Session), shared by the REST API and Server
 * Actions (§11.2 rule 2). Each takes the Supabase client of the current
 * request, so it acts as that user and is easy to test.
 *
 * Account enumeration: sign-up and password reset answer the same whether or
 * not the email is registered.
 */
import "server-only";

import type { AuthError, Session, SupabaseClient, User } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

import type {
  EmailOtpType,
  ForgotPasswordInput,
  ResetPasswordInput,
  SignInInput,
  SignUpInput,
} from "../validations";

type Client = SupabaseClient<Database>;

/** Maps a Supabase Auth error to our error model (§19.1 codes). */
export function toAuthAppError(error: AuthError | Error): AppError {
  const code = "code" in error ? (error.code as string | undefined) : undefined;
  const status = "status" in error ? (error.status as number | undefined) : undefined;

  switch (code) {
    case "invalid_credentials":
      return new AppError("UNAUTHENTICATED", {
        message: "Email or password is incorrect.",
        cause: error,
      });
    case "email_not_confirmed":
      return new AppError("UNAUTHENTICATED", {
        message: "Verify your email address first. Check your inbox for the link.",
        details: { reason: "email_not_confirmed" },
        cause: error,
      });
    case "weak_password":
      return new AppError("VALIDATION_FAILED", {
        details: { issues: [{ path: "password", message: "Choose a stronger password." }] },
        cause: error,
      });
    case "same_password":
      return new AppError("VALIDATION_FAILED", {
        details: {
          issues: [{ path: "password", message: "Choose a password you have not used before." }],
        },
        cause: error,
      });
    case "otp_expired":
    case "flow_state_expired":
    case "flow_state_not_found":
    case "bad_code_verifier":
      return new AppError("UNAUTHENTICATED", {
        message: "This link has expired or was already used. Request a new one.",
        details: { reason: "link_expired" },
        cause: error,
      });
    case "session_not_found":
    case "session_expired":
    case "refresh_token_not_found":
      return new AppError("UNAUTHENTICATED", { cause: error });
  }
  if (code?.startsWith("over_") || status === 429) {
    return new AppError("RATE_LIMITED", { cause: error });
  }
  return new AppError("INTERNAL", { cause: error });
}

export type SignUpResult = { status: "verification_sent" | "signed_in" };

export async function signUp(
  client: Client,
  input: SignUpInput,
  options: { emailRedirectTo: string },
): Promise<SignUpResult> {
  const { data, error } = await client.auth.signUp({
    email: input.email,
    password: input.password,
    options: {
      data: { full_name: input.fullName },
      emailRedirectTo: options.emailRedirectTo,
    },
  });

  if (error) {
    // An existing account must look exactly like a new one.
    if (error.code === "user_already_exists" || error.code === "email_exists") {
      logger.info("sign-up for an existing email", { reason: error.code });
      return { status: "verification_sent" };
    }
    throw toAuthAppError(error);
  }
  // With email confirmation off (local development), Supabase signs the user in directly.
  return { status: data.session ? "signed_in" : "verification_sent" };
}

export type SignInResult = { user: Pick<User, "id" | "email">; session: Session };

export async function signIn(client: Client, input: SignInInput): Promise<SignInResult> {
  const { data, error } = await client.auth.signInWithPassword({
    email: input.email,
    password: input.password,
  });
  if (error) throw toAuthAppError(error);
  return { user: { id: data.user.id, email: data.user.email }, session: data.session };
}

export async function requestPasswordReset(
  client: Client,
  input: ForgotPasswordInput,
  options: { redirectTo: string },
): Promise<void> {
  const { error } = await client.auth.resetPasswordForEmail(input.email, {
    redirectTo: options.redirectTo,
  });
  if (!error) return;
  // Unknown emails must look like known ones; only throttling is reported.
  const appError = toAuthAppError(error);
  if (appError.code === "RATE_LIMITED") throw appError;
  logger.warn("password reset request failed", { err: error });
}

/** Sets a new password for the signed-in user (after the reset link). */
export async function updatePassword(
  client: Client,
  input: Pick<ResetPasswordInput, "password">,
): Promise<void> {
  const { data, error: userError } = await client.auth.getUser();
  if (userError || !data.user) {
    throw new AppError("UNAUTHENTICATED", {
      message: "Your reset link has expired. Request a new one.",
      cause: userError ?? undefined,
    });
  }
  const { error } = await client.auth.updateUser({ password: input.password });
  if (error) throw toAuthAppError(error);
}

export type EmailLink = { code: string } | { tokenHash: string; type: EmailOtpType };

/**
 * Completes an email link (confirm sign-up, reset password, …) and starts a session.
 * `code`: PKCE link, opened in the browser that started the flow.
 * `tokenHash`: works on any device (requires the token_hash email template).
 */
export async function verifyEmailLink(client: Client, link: EmailLink): Promise<void> {
  const { error } =
    "code" in link
      ? await client.auth.exchangeCodeForSession(link.code)
      : await client.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
  if (error) throw toAuthAppError(error);
}
