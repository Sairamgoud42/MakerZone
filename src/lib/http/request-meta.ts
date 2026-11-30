/**
 * Who is calling, for audit records: client IP, user agent, request id.
 * Server only. Works with a Request (route handlers) or a Headers object
 * (Server Actions: `await headers()`).
 */
import "server-only";

import { isIP } from "node:net";

import { getRequestContext } from "@/lib/logger";

import { REQUEST_ID_HEADER } from "./request-id";

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

/**
 * The client IP. On Vercel `x-forwarded-for` is set by the platform (its first
 * entry is the client); `x-real-ip` is the fallback. Invalid values are dropped.
 */
function clientIp(headers: Headers): string | undefined {
  const candidate =
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? headers.get("x-real-ip")?.trim();
  return candidate && isIP(candidate) ? candidate : undefined;
}

export function requestMetaFromHeaders(headers: Headers): RequestMeta {
  return {
    ip: clientIp(headers),
    userAgent: headers.get("user-agent") ?? undefined,
    requestId: getRequestContext()?.requestId ?? headers.get(REQUEST_ID_HEADER) ?? undefined,
  };
}
