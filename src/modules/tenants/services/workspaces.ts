/**
 * The signed-in user's workspaces and the active business/branch (Task 3.5).
 * Same services for the REST API (/api/v1/me…) and the web switcher.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { z } from "zod";

import { serverEnv } from "@/lib/env/server";
import { AppError } from "@/lib/errors";
import {
  BRANCH_COOKIE,
  TENANT_COOKIE,
  selectionFromCookies,
  type TenantSelection,
} from "@/lib/http/tenant-context";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import {
  resolveActiveContext,
  type ActiveContext,
  type SwitchContextInput,
  type Workspace,
} from "../active-context";

type Client = SupabaseClient<Database>;

// The shape my_workspaces() returns (migration 20261130120821_my_workspaces).
const workspaceRowsSchema = z.array(
  z.object({
    tenant_id: z.string(),
    membership_id: z.string(),
    slug: z.string(),
    display_name: z.string(),
    business_type: z.string(),
    tenant_status: z.enum(["active", "suspended"]),
    is_owner: z.boolean(),
    all_branches: z.boolean(),
    roles: z.array(z.string()),
    branches: z.array(
      z.object({ id: z.string(), name: z.string(), code: z.string(), is_default: z.boolean() }),
    ),
  }),
);

export async function listWorkspaces(client: Client): Promise<Workspace[]> {
  const { data, error } = await client.rpc("my_workspaces");
  if (error) throw toAppErrorFromDatabase(error);

  const rows = workspaceRowsSchema.safeParse(data);
  if (!rows.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("my_workspaces returned an unexpected shape"),
    });
  }
  return rows.data.map((w) => ({
    tenantId: w.tenant_id,
    membershipId: w.membership_id,
    slug: w.slug,
    displayName: w.display_name,
    businessType: w.business_type,
    tenantStatus: w.tenant_status,
    isOwner: w.is_owner,
    allBranches: w.all_branches,
    roles: w.roles,
    branches: w.branches.map((b) => ({
      id: b.id,
      name: b.name,
      code: b.code,
      isDefault: b.is_default,
    })),
  }));
}

export interface WorkspaceContext {
  workspaces: Workspace[];
  active: ActiveContext | null;
}

/** The user's workspaces and the active one for this selection (see resolveActiveContext). */
export async function loadWorkspaceContext(
  client: Client,
  selection: TenantSelection,
): Promise<WorkspaceContext> {
  const workspaces = await listWorkspaces(client);
  return { workspaces, active: resolveActiveContext(workspaces, selection) };
}

/** Checks an explicit switch and returns the resulting active context. */
export async function switchActiveContext(
  client: Client,
  input: SwitchContextInput,
): Promise<ActiveContext> {
  const { active } = await loadWorkspaceContext(client, {
    tenantId: input.tenantId,
    branchId: input.branchId ?? null,
    explicit: true,
  });
  // An explicit, usable business always resolves.
  return active!;
}

// ── Web: the choice is remembered in cookies ────────────────────────────────
// httpOnly: only the server reads them. SameSite=Lax like the session cookies.
const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  secure: serverEnv.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
} as const;

/** The remembered selection, for Server Components and Server Actions. */
export async function readActiveContextCookies(): Promise<TenantSelection> {
  const store = await cookies();
  return selectionFromCookies({
    tenant: store.get(TENANT_COOKIE)?.value,
    branch: store.get(BRANCH_COOKIE)?.value,
  });
}

/** Remembers the active context. Only in Server Actions and Route Handlers. */
export async function writeActiveContextCookies(active: ActiveContext): Promise<void> {
  const store = await cookies();
  store.set(TENANT_COOKIE, active.tenantId, COOKIE_OPTIONS);
  if (active.branchId) store.set(BRANCH_COOKIE, active.branchId, COOKIE_OPTIONS);
  else store.delete(BRANCH_COOKIE);
}

/**
 * After a business's team sign-in (Task 12.5): opens that business, if the
 * user works there and it isn't already the remembered one. Otherwise the
 * remembered choice stays. Only in Server Actions and Route Handlers.
 */
export async function preferWorkspace(client: Client, tenantId: string): Promise<void> {
  if ((await readActiveContextCookies()).tenantId === tenantId) return;
  const active = resolveActiveContext(await listWorkspaces(client), {
    tenantId,
    branchId: null,
    explicit: false,
  });
  if (active?.tenantId === tenantId) await writeActiveContextCookies(active);
}
