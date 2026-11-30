/**
 * getRequestContext() (§11.2): who is calling, in which business and branch,
 * with what access, loaded once per request (one access_context() call).
 *
 *   export const POST = route(async (request) => {
 *     const ctx = await getRequestContext(request);
 *     requireAccess(ctx, { module: "business_admin", permission: "business_admin.branch.create" });
 *     …
 *   });
 *
 * Route handlers: getRequestContext(request) (headers, else cookies; Bearer or
 * cookie session). Server Actions and Server Components: getActionContext().
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { requestMetaFromHeaders, type RequestMeta } from "@/lib/http/request-meta";
import { readTenantSelection, type TenantSelection } from "@/lib/http/tenant-context";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

import {
  SUBSCRIPTION_STATUSES,
  checkAccess,
  type AccessRequirement,
  type AccessResult,
  type AccessSnapshot,
} from "../access";
import { resolveActiveContext } from "../active-context";
import { listWorkspaces, readActiveContextCookies } from "./workspaces";

type Client = SupabaseClient<Database>;

export interface RequestContext extends AccessSnapshot {
  userId: string;
  email: string | null;
  /** The active branch: chosen, else the default (or first) branch in scope. */
  branchId: string | null;
  /** The caller's client: RLS applies to every query made with it. */
  client: Client;
  meta: RequestMeta;
}

const limitSchema = z.object({
  soft: z.number().nullable().optional().default(null),
  hard: z.number().nullable().optional().default(null),
});

// The shape access_context() returns (migration 20261130130746_access_context).
const snapshotSchema = z
  .object({
    tenant: z.object({
      id: z.string(),
      slug: z.string(),
      display_name: z.string(),
      status: z.string(),
    }),
    membership: z.object({
      id: z.string(),
      is_owner: z.boolean(),
      all_branches: z.boolean(),
      branch_ids: z.array(z.string()),
      default_branch_id: z.string().nullable(),
    }),
    permissions: z.array(z.string()),
    subscription: z
      .object({
        status: z.enum(SUBSCRIPTION_STATUSES),
        plan_key: z.string(),
        trial_ends_at: z.string().nullable(),
        current_period_end: z.string(),
        grace_ends_at: z.string().nullable(),
        read_only_ends_at: z.string().nullable(),
        cancel_at_period_end: z.boolean(),
      })
      .nullable(),
    entitlements: z.record(
      z.string(),
      z.object({
        features: z.record(z.string(), z.unknown()),
        limits: z.record(z.string(), limitSchema),
      }),
    ),
    enabled_modules: z.array(z.string()),
    flags: z.record(z.string(), z.boolean()),
    usage: z.record(z.string(), z.number()),
  })
  .transform((c): AccessSnapshot => ({
    tenant: {
      id: c.tenant.id,
      slug: c.tenant.slug,
      displayName: c.tenant.display_name,
      status: c.tenant.status,
    },
    membership: {
      id: c.membership.id,
      isOwner: c.membership.is_owner,
      allBranches: c.membership.all_branches,
      branchIds: c.membership.branch_ids,
      defaultBranchId: c.membership.default_branch_id,
    },
    permissions: new Set(c.permissions),
    subscription: c.subscription && {
      status: c.subscription.status,
      planKey: c.subscription.plan_key,
      trialEndsAt: c.subscription.trial_ends_at,
      currentPeriodEnd: c.subscription.current_period_end,
      graceEndsAt: c.subscription.grace_ends_at,
      readOnlyEndsAt: c.subscription.read_only_ends_at,
      cancelAtPeriodEnd: c.subscription.cancel_at_period_end,
    },
    entitlements: c.entitlements,
    enabledModules: new Set(c.enabled_modules),
    flags: c.flags,
    usage: c.usage,
  }));

/** The access snapshot for one business, or null when the caller is not an active member. */
export async function loadAccessSnapshot(
  client: Client,
  tenantId: string,
): Promise<AccessSnapshot | null> {
  const { data, error } = await client.rpc("access_context", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error);
  if (data === null) return null;
  const parsed = snapshotSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("access_context returned an unexpected shape"),
    });
  }
  return parsed.data;
}

/** The chosen branch if in scope; explicit choices out of scope are an error. */
function activeBranch(snapshot: AccessSnapshot, selection: TenantSelection): string | null {
  const { branchIds, defaultBranchId } = snapshot.membership;
  if (selection.branchId) {
    if (branchIds.includes(selection.branchId)) return selection.branchId;
    if (selection.explicit) {
      throw new AppError("FORBIDDEN", { message: "You do not have access to this branch." });
    }
  }
  if (defaultBranchId && branchIds.includes(defaultBranchId)) return defaultBranchId;
  return branchIds[0] ?? null;
}

/** Builds the context: the chosen business if usable, else (remembered choices only) a fallback. */
export async function buildRequestContext(
  client: Client,
  user: { userId: string; email: string | null },
  selection: TenantSelection,
  meta: RequestMeta,
): Promise<RequestContext> {
  let snapshot = selection.tenantId ? await loadAccessSnapshot(client, selection.tenantId) : null;
  let effective = selection;

  if (!snapshot) {
    if (selection.explicit) throw new AppError("NOT_A_MEMBER");
    // No (usable) remembered business: the first active workspace.
    const active = resolveActiveContext(await listWorkspaces(client), {
      tenantId: null,
      branchId: null,
      explicit: false,
    });
    if (!active) {
      throw new AppError("NOT_A_MEMBER", { message: "You are not a member of any business yet." });
    }
    snapshot = await loadAccessSnapshot(client, active.tenantId);
    if (!snapshot) throw new AppError("NOT_A_MEMBER");
    effective = { tenantId: active.tenantId, branchId: active.branchId, explicit: false };
  }

  return {
    ...snapshot,
    ...user,
    branchId: activeBranch(snapshot, effective),
    client,
    meta,
  };
}

/** For Route Handlers: Bearer or cookie session; X-Tenant-Id / X-Branch-Id, else cookies. */
export async function getRequestContext(request: Request): Promise<RequestContext> {
  const { client, userId, email } = await createAuthenticatedClient(request);
  const selection = readTenantSelection(request);
  return buildRequestContext(
    client,
    { userId, email },
    selection,
    requestMetaFromHeaders(request.headers),
  );
}

/** For Server Actions and Server Components: cookie session and the remembered choice. */
export async function getActionContext(): Promise<RequestContext> {
  const client = await createSupabaseServerClient();
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) throw new AppError("UNAUTHENTICATED");
  const email = typeof data.claims.email === "string" ? data.claims.email : null;
  return buildRequestContext(
    client,
    { userId: data.claims.sub, email },
    await readActiveContextCookies(),
    requestMetaFromHeaders(await headers()),
  );
}

/**
 * The guard (§14). Throws the matching AppError, or returns soft-limit warnings.
 * `branchId: "active"` checks the request's active branch.
 */
export function requireAccess(
  ctx: RequestContext,
  requirement: Omit<AccessRequirement, "branchId"> & { branchId?: string | null | "active" },
): AccessResult {
  const branchId = requirement.branchId === "active" ? ctx.branchId : requirement.branchId;
  if (requirement.branchId === "active" && !branchId) {
    throw new AppError("FORBIDDEN", { message: "Choose a branch first." });
  }
  return checkAccess(ctx, { ...requirement, branchId });
}
