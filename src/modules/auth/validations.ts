/**
 * Auth input schemas, shared by the forms (client), Server Actions and the
 * REST API (§19.1). Client-safe: no server imports.
 */
import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 10;
/** bcrypt (Supabase Auth) only uses the first 72 bytes. */
export const PASSWORD_MAX_BYTES = 72;

export const emailSchema = z
  .string({ error: "Enter your email address." })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Enter a valid email address." }));

export const passwordSchema = z
  .string({ error: "Enter a password." })
  .min(PASSWORD_MIN_LENGTH, { error: `Use at least ${PASSWORD_MIN_LENGTH} characters.` })
  .refine((v) => new TextEncoder().encode(v).length <= PASSWORD_MAX_BYTES, {
    error: "Use at most 72 characters.",
  })
  .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v), {
    error: "Use at least one letter and one number.",
  });

export const signUpSchema = z.object({
  fullName: z
    .string({ error: "Enter your name." })
    .trim()
    .min(1, { error: "Enter your name." })
    .max(200, { error: "Use at most 200 characters." }),
  email: emailSchema,
  password: passwordSchema,
  /** The Terms of Service and the Privacy Policy, accepted (Task 12.8). */
  acceptLegal: z.literal(true, {
    error: "Agree to the Terms of Service and the Privacy Policy to create an account.",
  }),
});

export const signInSchema = z.object({
  email: emailSchema,
  // Not re-validated against the policy: older passwords must still work.
  password: z.string({ error: "Enter your password." }).min(1, { error: "Enter your password." }),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    error: "The passwords do not match.",
  });

/** Email link types Supabase sends (confirm sign-up, reset password, invite, …). */
export const EMAIL_OTP_TYPES = [
  "signup",
  "email",
  "recovery",
  "invite",
  "magiclink",
  "email_change",
] as const;
export type EmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** A 6-digit code from an authenticator app (TOTP). */
export const totpCodeSchema = z.object({
  factorId: z.uuid(),
  code: z
    .string({ error: "Enter the 6-digit code." })
    .trim()
    .regex(/^[0-9]{6}$/, { error: "Enter the 6-digit code from your authenticator app." }),
});
export type TotpCodeInput = z.infer<typeof totpCodeSchema>;
