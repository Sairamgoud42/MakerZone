/**
 * CAPTCHA adapter (§28: infrastructure adapters live in src/services): checks
 * a Cloudflare Turnstile token from a public form (the booking portal) with
 * Turnstile's siteverify API.
 *
 * Without TURNSTILE_SECRET_KEY nothing is checked (local development, CI); a
 * production deployment must set it (the release workflow requires it).
 * Cloudflare's test keys (always pass / always fail) work for staging.
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function captchaEnabled(): boolean {
  return Boolean(serverEnv.TURNSTILE_SECRET_KEY);
}

/**
 * Throws VALIDATION_FAILED (on `captchaToken`) when the token is missing,
 * expired, already used or fake; INTERNAL when Turnstile can't be reached.
 */
export async function verifyCaptcha(token: string | undefined, ip?: string): Promise<void> {
  const secret = serverEnv.TURNSTILE_SECRET_KEY;
  if (!secret) return;

  const refused = () =>
    new AppError("VALIDATION_FAILED", {
      message: "Please confirm you're not a robot, then try again.",
      details: {
        issues: [{ path: "captchaToken", message: "Please confirm you're not a robot." }],
      },
    });
  if (!token || token.length > 2048) throw refused();

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);

  let result: { success?: unknown; "error-codes"?: unknown };
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`siteverify answered ${response.status}`);
    result = (await response.json()) as typeof result;
  } catch (error) {
    throw new AppError("INTERNAL", { message: "The CAPTCHA could not be checked.", cause: error });
  }

  if (result.success !== true) {
    logger.info("captcha refused", { error_codes: result["error-codes"] });
    throw refused();
  }
}
