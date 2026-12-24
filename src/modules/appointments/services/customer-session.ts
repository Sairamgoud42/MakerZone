/**
 * The customer portal's session cookie (Task 10.8) and the business a public
 * request is for. The cookie is httpOnly, on the business's host only (no
 * Domain), SameSite=Lax (so another site can't post with it) and Secure over
 * HTTPS. It holds a random token; the database keeps only its hash. No
 * database calls here (see ./customer-portal).
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";
import { AppError } from "@/lib/errors";
import { SITE_TENANT_HEADER } from "@/lib/http/host-headers";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";

import { CUSTOMER_SESSION_COOKIE } from "../customer-portal";

/** Who is asking (from the platform's headers). */
export interface CustomerCaller {
  ip?: string;
  userAgent?: string;
}

const CLOSED = "Online booking is not available here.";

/** The business whose site this is (the proxy's header); 404 elsewhere. */
export function siteTenantId(request: Request): string {
  const tenantId = request.headers.get(SITE_TENANT_HEADER);
  if (!tenantId) throw new AppError("NOT_FOUND", { message: CLOSED });
  return tenantId;
}

export function customerCaller(request: Request): CustomerCaller {
  const meta = requestMetaFromHeaders(request.headers);
  return { ip: meta.ip, userAgent: meta.userAgent };
}

/** The value of one cookie in a Cookie header. */
export function cookieValue(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || undefined;
  }
  return undefined;
}

export const customerToken = (request: Request) =>
  cookieValue(request.headers.get("cookie"), CUSTOMER_SESSION_COOKIE);

const secure = (request: Request) =>
  new URL(request.url).protocol === "https:" || serverEnv.NODE_ENV === "production";

/** Set-Cookie for a new session, until it ends. */
export function sessionCookie(request: Request, token: string, expiresAt: string): string {
  const maxAge = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  return [
    `${CUSTOMER_SESSION_COOKIE}=${token}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure(request) ? ["Secure"] : []),
  ].join("; ");
}

/** Set-Cookie that removes it. */
export function clearedSessionCookie(request: Request): string {
  return [
    `${CUSTOMER_SESSION_COOKIE}=`,
    "Path=/",
    "Max-Age=0",
    "HttpOnly",
    "SameSite=Lax",
    ...(secure(request) ? ["Secure"] : []),
  ].join("; ");
}
