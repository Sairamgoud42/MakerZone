/**
 * Standard error codes (requirements §19.1) and the HTTP status each maps to.
 *
 * Clients switch on `code`, never on `message`. Adding a code is an API change:
 * document it in the API conventions and keep the status stable once released.
 */
export const ERROR_CODES = {
  /** No valid session or token. */
  UNAUTHENTICATED: { status: 401, message: "Sign in to continue." },
  /** Authenticated, but the role does not grant this action (or branch scope). */
  FORBIDDEN: { status: 403, message: "You don't have permission to do this." },
  /**
   * Signed in, but this needs a second factor first (platform admins: TOTP,
   * session level aal2). Added in Task 4.1.
   */
  MFA_REQUIRED: { status: 403, message: "Verify with your authenticator app to continue." },
  /** Not an active member of the tenant, or the tenant is suspended. */
  NOT_A_MEMBER: { status: 403, message: "You are not a member of this business." },
  /** The tenant has not paid for the module. UI shows an upgrade card (§17). */
  MODULE_NOT_ENTITLED: { status: 403, message: "Your plan does not include this module." },
  /** Paid for, but turned off by the tenant admin. */
  MODULE_DISABLED: { status: 403, message: "This module is turned off for your business." },
  /** Feature flag off: behaves as if the feature does not exist (§14 check 6). */
  FEATURE_DISABLED: { status: 404, message: "This feature is not available." },
  /** Plan limit reached on a create action. 402, not 429 (429 is rate limiting only). */
  QUOTA_EXCEEDED: { status: 402, message: "You have reached your plan limit." },
  /** Subscription is in read-only state (expired / grace ended): writes are blocked. */
  SUBSCRIPTION_READ_ONLY: {
    status: 402,
    message: "Your subscription is read-only. Renew to make changes.",
  },
  /**
   * Subscription suspended or expired (§16.2): only billing stays reachable.
   * Added in Task 3.8 (not in the original §19.1 list).
   */
  SUBSCRIPTION_INACTIVE: {
    status: 402,
    message: "Your subscription is not active. Renew it to continue.",
  },
  /** Input failed validation. `details.issues` lists each problem. */
  VALIDATION_FAILED: { status: 422, message: "Some fields are invalid." },
  NOT_FOUND: { status: 404, message: "Not found." },
  /** Unique constraint, stale version (optimistic locking) or invalid state change. */
  CONFLICT: {
    status: 409,
    message: "This conflicts with the current state. Reload and try again.",
  },
  /** Booking overlaps another (exclusion constraint on appointment_services). */
  SLOT_UNAVAILABLE: { status: 409, message: "This time slot is no longer available." },
  INSUFFICIENT_STOCK: { status: 409, message: "Not enough stock." },
  RATE_LIMITED: { status: 429, message: "Too many requests. Try again shortly." },
  /** Anything unexpected. The real cause is logged, never sent to the client. */
  INTERNAL: {
    status: 500,
    message: "Something went wrong. If it keeps happening, contact support with the request ID.",
  },
} as const satisfies Record<string, { status: number; message: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && Object.hasOwn(ERROR_CODES, value);
}
