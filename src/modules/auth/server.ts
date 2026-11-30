/**
 * Server-only API of the auth module (services). Client code imports
 * "@/modules/auth" instead.
 */
import "server-only";

export {
  requestPasswordReset,
  signIn,
  signUp,
  toAuthAppError,
  updatePassword,
  verifyEmailLink,
  type EmailLink,
  type SignInResult,
  type SignUpResult,
} from "./services/auth-service";
