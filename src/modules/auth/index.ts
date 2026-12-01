/**
 * Public API of the auth module: session, RBAC, guards and permissions.
 *
 * This entry is client-safe (schemas and types, used by the forms). Server
 * code imports the services from "@/modules/auth/server".
 * Other modules, routes and components import only these two entries
 * (enforced by eslint-plugin-boundaries).
 */
export {
  EMAIL_OTP_TYPES,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  emailSchema,
  forgotPasswordSchema,
  passwordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  totpCodeSchema,
  type EmailOtpType,
  type ForgotPasswordInput,
  type ResetPasswordInput,
  type SignInInput,
  type SignUpInput,
  type TotpCodeInput,
} from "./validations";
