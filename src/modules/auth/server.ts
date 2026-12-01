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
export { getProfile, type Profile } from "./services/profile";
export {
  getMfaStatus,
  startTotpEnrollment,
  verifyTotp,
  type MfaStatus,
  type TotpEnrollment,
} from "./services/mfa";
