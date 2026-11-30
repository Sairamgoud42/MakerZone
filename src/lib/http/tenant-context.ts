/**
 * Which business and branch a workspace request targets (§13.2, §19.1):
 *
 *   - `X-Tenant-Id` (+ optional `X-Branch-Id`) headers: mobile and API clients.
 *     An explicit choice: a business or branch the user cannot use is an error.
 *   - otherwise the `mz_tenant` / `mz_branch` cookies the web switcher sets.
 *     A remembered choice: if it no longer applies, the app falls back.
 *
 * Never trusted on its own: the selection is checked against the caller's
 * memberships (my_workspaces), and every database function and RLS policy
 * re-checks membership and permissions. Client-safe (no server imports).
 */
import { z } from "zod";

import { AppError } from "@/lib/errors";

export const TENANT_HEADER = "x-tenant-id";
export const BRANCH_HEADER = "x-branch-id";
export const TENANT_COOKIE = "mz_tenant";
export const BRANCH_COOKIE = "mz_branch";

export interface TenantSelection {
  tenantId: string | null;
  branchId: string | null;
  /** true when sent in headers (strict), false when remembered in cookies (lenient). */
  explicit: boolean;
}

const uuid = z.uuid();

function headerError(header: string, message: string): AppError {
  return new AppError("VALIDATION_FAILED", {
    message,
    details: { issues: [{ path: header, message }] },
  });
}

/** Reads one cookie from a Cookie header (values are uuids; no decoding needed). */
export function readCookie(cookieHeader: string | null, name: string): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}

/** Cookie values that are not uuids are ignored (treated as no choice). */
export function selectionFromCookies(values: {
  tenant?: string | null;
  branch?: string | null;
}): TenantSelection {
  const tenantId = uuid.safeParse(values.tenant).data ?? null;
  const branchId = tenantId ? (uuid.safeParse(values.branch).data ?? null) : null;
  return { tenantId, branchId, explicit: false };
}

export function readTenantSelection(request: Request): TenantSelection {
  const tenantHeader = request.headers.get(TENANT_HEADER);
  const branchHeader = request.headers.get(BRANCH_HEADER);

  if (tenantHeader === null) {
    if (branchHeader !== null) {
      throw headerError("X-Tenant-Id", "Send X-Tenant-Id together with X-Branch-Id.");
    }
    const cookies = request.headers.get("cookie");
    return selectionFromCookies({
      tenant: readCookie(cookies, TENANT_COOKIE),
      branch: readCookie(cookies, BRANCH_COOKIE),
    });
  }

  const tenantId = uuid.safeParse(tenantHeader);
  if (!tenantId.success)
    throw headerError("X-Tenant-Id", "X-Tenant-Id must be a business id (uuid).");
  if (branchHeader === null) return { tenantId: tenantId.data, branchId: null, explicit: true };

  const branchId = uuid.safeParse(branchHeader);
  if (!branchId.success)
    throw headerError("X-Branch-Id", "X-Branch-Id must be a branch id (uuid).");
  return { tenantId: tenantId.data, branchId: branchId.data, explicit: true };
}

/**
 * The business id for a workspace request (header, else the web cookie).
 * Task 3.8's getRequestContext() replaces this with the full checked context.
 */
export function requireTenantId(request: Request): string {
  const { tenantId } = readTenantSelection(request);
  if (!tenantId) {
    throw headerError("X-Tenant-Id", "Choose a business: send its id in the X-Tenant-Id header.");
  }
  return tenantId;
}
