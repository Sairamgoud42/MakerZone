/**
 * Server-only API of the auth module (services). Client code imports
 * "@/modules/auth" instead.
 */
import "server-only";

export {
  requestPasswordReset,
  signIn,
  signOut,
  signOutBearer,
  signUp,
  toAuthAppError,
  updatePassword,
  verifyEmailLink,
  type EmailLink,
  type SignInResult,
  type SignOutScope,
  type SignUpResult,
} from "./services/auth-service";
export { recordAuthEvent, type AuthEvent, type AuthEventSubject } from "./services/auth-events";
export { handleSendEmailHook, type SendEmailHookOutcome } from "./services/send-email-hook";
export { getProfile, type Profile } from "./services/profile";
export {
  SIGN_IN_EVENTS,
  listMemberSecurity,
  listSignInActivity,
  type SignInActivity,
  type SignInEvent,
} from "./services/security";
export { SIGN_IN_LOCKOUT, assertSignInAllowed } from "./services/sign-in-guard";
export {
  getMfaStatus,
  needsMfaCode,
  removeTotp,
  startTotpEnrollment,
  verifyTotp,
  type MfaStatus,
  type TotpEnrollment,
} from "./services/mfa";
