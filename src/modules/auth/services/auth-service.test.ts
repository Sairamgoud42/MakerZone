import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

import {
  requestPasswordReset,
  signIn,
  signUp,
  toAuthAppError,
  updatePassword,
  verifyEmailLink,
} from "./auth-service";

/** An AuthError-like value, as Supabase returns them. */
const authError = (code: string, status = 400) =>
  Object.assign(new Error(code), { name: "AuthApiError", code, status, __isAuthError: true });

/** A Supabase client whose auth methods are mocks. */
function fakeClient(auth: Record<string, unknown>) {
  return { auth } as unknown as SupabaseClient<Database>;
}

const session = { access_token: "at", refresh_token: "rt", token_type: "bearer", expires_at: 1 };

describe("toAuthAppError", () => {
  it.each([
    ["invalid_credentials", "UNAUTHENTICATED"],
    ["email_not_confirmed", "UNAUTHENTICATED"],
    ["weak_password", "VALIDATION_FAILED"],
    ["same_password", "VALIDATION_FAILED"],
    ["otp_expired", "UNAUTHENTICATED"],
    ["over_email_send_rate_limit", "RATE_LIMITED"],
    ["something_new", "INTERNAL"],
  ])("maps %s to %s", (code, expected) => {
    expect(toAuthAppError(authError(code)).code).toBe(expected);
  });

  it("treats any 429 as rate limiting", () => {
    expect(toAuthAppError(authError("unknown", 429)).code).toBe("RATE_LIMITED");
  });

  it("puts password problems on the password field", () => {
    expect(toAuthAppError(authError("weak_password")).details).toEqual({
      issues: [{ path: "password", message: expect.any(String) }],
    });
  });
});

describe("signUp", () => {
  const input = { fullName: "Asha Rao", email: "asha@example.com", password: "salon2026ok" };
  const options = { emailRedirectTo: "http://localhost:3000/auth/confirm?next=/" };

  it("sends the name as metadata and the confirm link", async () => {
    const auth = { signUp: vi.fn().mockResolvedValue({ data: { session: null }, error: null }) };
    await expect(signUp(fakeClient(auth), input, options)).resolves.toEqual({
      status: "verification_sent",
    });
    expect(auth.signUp).toHaveBeenCalledWith({
      email: "asha@example.com",
      password: "salon2026ok",
      options: { data: { full_name: "Asha Rao" }, emailRedirectTo: options.emailRedirectTo },
    });
  });

  it("answers the same for an existing email (no account enumeration)", async () => {
    vi.spyOn(logger, "info").mockImplementation(() => {});
    const auth = {
      signUp: vi.fn().mockResolvedValue({ data: {}, error: authError("user_already_exists", 422) }),
    };
    await expect(signUp(fakeClient(auth), input, options)).resolves.toEqual({
      status: "verification_sent",
    });
  });

  it("reports signed_in when email confirmation is off", async () => {
    const auth = { signUp: vi.fn().mockResolvedValue({ data: { session }, error: null }) };
    await expect(signUp(fakeClient(auth), input, options)).resolves.toEqual({
      status: "signed_in",
    });
  });

  it("surfaces rate limiting", async () => {
    const auth = {
      signUp: vi
        .fn()
        .mockResolvedValue({ data: {}, error: authError("over_email_send_rate_limit", 429) }),
    };
    await expect(signUp(fakeClient(auth), input, options)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });
});

describe("signIn", () => {
  it("returns the user and session", async () => {
    const auth = {
      signInWithPassword: vi.fn().mockResolvedValue({
        data: { user: { id: "u1", email: "a@b.co", phone: "x" }, session },
        error: null,
      }),
    };
    await expect(signIn(fakeClient(auth), { email: "a@b.co", password: "pw" })).resolves.toEqual({
      user: { id: "u1", email: "a@b.co" },
      session,
    });
  });

  it("rejects wrong credentials with one generic message", async () => {
    const auth = {
      signInWithPassword: vi
        .fn()
        .mockResolvedValue({ data: {}, error: authError("invalid_credentials") }),
    };
    const error = await signIn(fakeClient(auth), { email: "a@b.co", password: "pw" }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: "UNAUTHENTICATED",
      message: "Email or password is incorrect.",
    });
  });
});

describe("requestPasswordReset", () => {
  const options = { redirectTo: "http://localhost:3000/auth/confirm?next=/reset-password" };

  it("sends the reset link", async () => {
    const auth = { resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }) };
    await requestPasswordReset(fakeClient(auth), { email: "a@b.co" }, options);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("a@b.co", options);
  });

  it("does not reveal failures other than rate limiting", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    const auth = {
      resetPasswordForEmail: vi.fn().mockResolvedValue({ error: authError("user_not_found", 404) }),
    };
    await expect(
      requestPasswordReset(fakeClient(auth), { email: "a@b.co" }, options),
    ).resolves.toBeUndefined();
  });

  it("reports rate limiting", async () => {
    const auth = {
      resetPasswordForEmail: vi
        .fn()
        .mockResolvedValue({ error: authError("over_email_send_rate_limit", 429) }),
    };
    await expect(
      requestPasswordReset(fakeClient(auth), { email: "a@b.co" }, options),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });
});

describe("updatePassword", () => {
  it("needs a signed-in user (from the reset link)", async () => {
    const auth = {
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      updateUser: vi.fn(),
    };
    await expect(
      updatePassword(fakeClient(auth), { password: "salon2026ok" }),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("updates the password of the signed-in user", async () => {
    const auth = {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } }, error: null }),
      updateUser: vi.fn().mockResolvedValue({ error: null }),
    };
    await updatePassword(fakeClient(auth), { password: "salon2026ok" });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "salon2026ok" });
  });
});

describe("verifyEmailLink", () => {
  it("exchanges a PKCE code", async () => {
    const auth = { exchangeCodeForSession: vi.fn().mockResolvedValue({ error: null }) };
    await verifyEmailLink(fakeClient(auth), { code: "abc" });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
  });

  it("verifies a token hash", async () => {
    const auth = { verifyOtp: vi.fn().mockResolvedValue({ error: null }) };
    await verifyEmailLink(fakeClient(auth), { tokenHash: "th", type: "recovery" });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "th", type: "recovery" });
  });

  it("reports an expired link", async () => {
    const auth = { verifyOtp: vi.fn().mockResolvedValue({ error: authError("otp_expired", 403) }) };
    await expect(
      verifyEmailLink(fakeClient(auth), { tokenHash: "th", type: "signup" }),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
      details: { reason: "link_expired" },
    });
  });
});
