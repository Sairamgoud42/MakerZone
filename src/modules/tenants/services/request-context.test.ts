import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { buildRequestContext, requireAccess } from "./request-context";

vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));

const T1 = "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11";
const T2 = "7f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11";

const context = (tenantId: string) => ({
  tenant: { id: tenantId, slug: "glow", display_name: "Glow", status: "active" },
  membership: {
    id: "m-1",
    is_owner: false,
    all_branches: false,
    branch_ids: ["b-1", "b-2"],
    default_branch_id: "b-0",
  },
  permissions: ["business_admin.branch.view"],
  subscription: {
    status: "active",
    plan_key: "growth",
    trial_ends_at: null,
    current_period_end: "2999-01-01T00:00:00Z",
    grace_ends_at: null,
    read_only_ends_at: null,
    cancel_at_period_end: false,
  },
  entitlements: { business_admin: { features: {}, limits: { branches: { soft: 1, hard: 2 } } } },
  enabled_modules: ["business_admin"],
  flags: {},
  usage: { branches: 1 },
});

const workspace = (tenantId: string) => ({
  tenant_id: tenantId,
  membership_id: "m-1",
  slug: "glow",
  display_name: "Glow",
  business_type: "salon",
  tenant_status: "active",
  is_owner: false,
  all_branches: false,
  roles: ["staff"],
  branches: [{ id: "b-1", name: "Main", code: "MAIN", is_default: true }],
});

/** access_context answers for the tenants in `members`; my_workspaces lists them. */
function client(members: string[]) {
  const rpc = vi.fn(async (fn: string, args?: { p_tenant_id?: string }) => {
    if (fn === "access_context") {
      return {
        data: members.includes(args!.p_tenant_id!) ? context(args!.p_tenant_id!) : null,
        error: null,
      };
    }
    return { data: members.map(workspace), error: null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

const user = { userId: "u-1", email: "a@example.com" };
const meta = { requestId: "r-1" };

describe("buildRequestContext", () => {
  it("loads the chosen business", async () => {
    const c = client([T1]);
    const ctx = await buildRequestContext(
      c.client,
      user,
      { tenantId: T1, branchId: "b-2", explicit: true },
      meta,
    );
    expect(ctx).toMatchObject({ userId: "u-1", tenant: { id: T1 }, branchId: "b-2" });
    expect(ctx.permissions.has("business_admin.branch.view")).toBe(true);
    expect(c.rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects an explicit business the user is not a member of", async () => {
    const c = client([T1]);
    await expect(
      buildRequestContext(c.client, user, { tenantId: T2, branchId: null, explicit: true }, meta),
    ).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
  });

  it("rejects an explicit branch out of scope", async () => {
    const c = client([T1]);
    await expect(
      buildRequestContext(c.client, user, { tenantId: T1, branchId: "b-9", explicit: true }, meta),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("falls back from a remembered business the user left", async () => {
    const c = client([T1]);
    const ctx = await buildRequestContext(
      c.client,
      user,
      { tenantId: T2, branchId: "b-9", explicit: false },
      meta,
    );
    expect(ctx.tenant.id).toBe(T1);
  });

  it("uses the first branch in scope when the default is not", async () => {
    const c = client([T1]);
    const ctx = await buildRequestContext(
      c.client,
      user,
      { tenantId: T1, branchId: null, explicit: false },
      meta,
    );
    expect(ctx.branchId).toBe("b-1");
  });

  it("tells a user without any business", async () => {
    const c = client([]);
    await expect(
      buildRequestContext(
        c.client,
        user,
        { tenantId: null, branchId: null, explicit: false },
        meta,
      ),
    ).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
  });
});

describe("requireAccess", () => {
  it("checks the active branch when asked", async () => {
    const c = client([T1]);
    const ctx = await buildRequestContext(
      c.client,
      user,
      { tenantId: T1, branchId: "b-2", explicit: true },
      meta,
    );
    expect(
      requireAccess(ctx, {
        module: "business_admin",
        permission: "business_admin.branch.view",
        branchId: "active",
      }),
    ).toEqual({ warnings: [] });
    expect(() =>
      requireAccess(ctx, { module: "business_admin", permission: "business_admin.branch.create" }),
    ).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });
});
