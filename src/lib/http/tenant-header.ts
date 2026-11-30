/**
 * The tenant a workspace request targets: `X-Tenant-Id` (§13.2, §19.1).
 *
 * Never trusted on its own: every database function and RLS policy re-checks
 * the caller's membership and permissions in that tenant. Task 3.8's
 * getRequestContext() builds the full active context on top of this.
 */
import { z } from "zod";

import { AppError } from "@/lib/errors";

export const TENANT_HEADER = "x-tenant-id";

export function requireTenantIdHeader(request: Request): string {
  const parsed = z.uuid().safeParse(request.headers.get(TENANT_HEADER));
  if (!parsed.success) {
    throw new AppError("VALIDATION_FAILED", {
      message: "Send the business id in the X-Tenant-Id header.",
      details: { issues: [{ path: "X-Tenant-Id", message: "A business id (uuid) is required." }] },
    });
  }
  return parsed.data;
}
