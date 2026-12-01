/**
 * TOTP multi-factor authentication (§26.1): mandatory for platform admins.
 *
 * Supabase Auth keeps the factors. Enrolling gives a QR code / secret for an
 * authenticator app; verifying a code raises the session to aal2. Works with
 * a client that holds the user's session (the cookie client in Server
 * Actions), because enrolment and verification update that session.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/http/request-meta";
import type { Database } from "@/types/database";

import { recordAuthEvent } from "./auth-events";

type Client = SupabaseClient<Database>;

export interface MfaStatus {
  /** aal2 once a factor was verified in this session. */
  currentLevel: "aal1" | "aal2" | null;
  /** The verified authenticator, if the user has one. */
  verifiedFactorId: string | null;
}

export interface TotpEnrollment {
  factorId: string;
  /** SVG data URL to show as an image. */
  qrCode: string;
  /** For typing into the app when the QR code cannot be scanned. */
  secret: string;
}

export async function getMfaStatus(client: Client): Promise<MfaStatus> {
  const [aal, factors] = await Promise.all([
    client.auth.mfa.getAuthenticatorAssuranceLevel(),
    client.auth.mfa.listFactors(),
  ]);
  if (aal.error) throw new AppError("UNAUTHENTICATED", { cause: aal.error });
  if (factors.error) throw new AppError("UNAUTHENTICATED", { cause: factors.error });
  return {
    currentLevel:
      aal.data.currentLevel === "aal2" ? "aal2" : aal.data.currentLevel === "aal1" ? "aal1" : null,
    verifiedFactorId: factors.data.totp[0]?.id ?? null,
  };
}

/** Starts enrolment; earlier unfinished attempts are removed first. */
export async function startTotpEnrollment(client: Client): Promise<TotpEnrollment> {
  const factors = await client.auth.mfa.listFactors();
  if (factors.error) throw new AppError("UNAUTHENTICATED", { cause: factors.error });
  for (const factor of factors.data.all) {
    if (factor.factor_type === "totp" && factor.status === "unverified") {
      await client.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data, error } = await client.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
  });
  if (error) {
    throw new AppError("INTERNAL", {
      message: "Could not start authenticator setup.",
      cause: error,
    });
  }
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Verifies a 6-digit code; on success the session becomes aal2. */
export async function verifyTotp(
  client: Client,
  input: { factorId: string; code: string },
  subject: { userId: string; email?: string },
  meta: RequestMeta = {},
): Promise<void> {
  const { error } = await client.auth.mfa.challengeAndVerify(input);
  if (error) {
    await recordAuthEvent("mfa_failed", subject, meta);
    throw new AppError("VALIDATION_FAILED", {
      message: "That code didn't work. Check the time on your phone and try the newest code.",
      details: { issues: [{ path: "code", message: "That code didn't work." }] },
      cause: error,
    });
  }
  await recordAuthEvent("mfa_verified", subject, meta);
}
