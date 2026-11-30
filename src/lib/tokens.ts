/**
 * Secret tokens for links (invitations, …). Only the SHA-256 hash is stored;
 * the token itself exists in memory and in the link sent to the user.
 */
import "server-only";

import { createHash, randomBytes } from "node:crypto";

/** 256 bits of randomness, URL-safe (43 characters). */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Lowercase hex SHA-256 of a token: what the database stores and looks up. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
