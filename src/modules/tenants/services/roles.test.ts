import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createRole, deleteRole, listRoles, updateMemberAccess, updateRole } from "./roles";

function client(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

async function caught(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("listRoles", () => {
  it("returns roles in camelCase", async () => {
    const c = client({
      data: [
        {
          id: "r-1",
          key: "owner",
          name: "Owner",
          description: null,
          is_system: true,
          is_locked: true,
          member_count: 1,
          permissions: [{ key: "business_admin.user.view", scope: "all" }],
        },
      ],
      error: null,
    });
    expect(await listRoles(c.client, "t-1")).toEqual([
      {
        id: "r-1",
        key: "owner",
        name: "Owner",
        description: null,
        isSystem: true,
        isLocked: true,
        memberCount: 1,
        permissions: [{ key: "business_admin.user.view", scope: "all" }],
      },
    ]);
  });
});

describe("updateMemberAccess", () => {
  it("sends no branch list with all branches", async () => {
    const c = client({ data: null, error: null });
    await updateMemberAccess(c.client, "m-1", {
      roleIds: ["r-1"],
      allBranches: true,
      branchIds: ["b-1"],
    });
    expect(c.rpc).toHaveBeenCalledWith("update_member_access", {
      p_member_id: "m-1",
      p_role_ids: ["r-1"],
      p_all_branches: true,
      p_branch_ids: [],
    });
  });

  it.each([
    [
      { code: "42501", message: "you cannot grant permissions you do not hold" },
      "FORBIDDEN",
      /don't have yourself/,
    ],
    [
      { code: "MZ007", message: "the owner role cannot be given" },
      "VALIDATION_FAILED",
      /Owner role/,
    ],
    [
      { code: "MZ015", message: "you cannot change your own access" },
      "CONFLICT",
      /your own access/,
    ],
    [{ code: "23503", message: "unknown role" }, "VALIDATION_FAILED", /no longer exists/],
  ])("explains %o", async (error, code, message) => {
    const c = client({ data: null, error });
    const result = await caught(
      updateMemberAccess(c.client, "m-1", { roleIds: ["r"], allBranches: true, branchIds: [] }),
    );
    expect(isAppError(result) && result.code).toBe(code);
    expect(isAppError(result) && result.message).toMatch(message);
  });

  it("puts a missing branch on the branches field", async () => {
    const c = client({
      data: null,
      error: { code: "MZ011", message: "choose all branches or at least one branch" },
    });
    const result = await caught(
      updateMemberAccess(c.client, "m-1", { roleIds: ["r"], allBranches: false, branchIds: [] }),
    );
    expect(isAppError(result) && result.details).toMatchObject({
      issues: [{ path: "branchIds" }],
    });
  });
});

describe("custom roles (Task 11.8)", () => {
  const grants = [{ key: "core.customer.view", scope: "all" as const }];

  it("creates a role and returns its id", async () => {
    const c = client({ data: "r-9", error: null });
    expect(await createRole(c.client, "t-1", { name: "Desk", permissions: grants })).toBe("r-9");
    expect(c.rpc).toHaveBeenCalledWith("create_role", {
      p_tenant_id: "t-1",
      p_role: { name: "Desk", description: null, permissions: grants },
    });
  });

  it("sends only the fields that change", async () => {
    const c = client({ data: null, error: null });
    await updateRole(c.client, "t-1", "r-9", { name: "Desk", permissions: undefined });
    expect(c.rpc).toHaveBeenCalledWith("update_role", {
      p_tenant_id: "t-1",
      p_role_id: "r-9",
      p_role: { name: "Desk" },
    });
    await deleteRole(c.client, "t-1", "r-9");
    expect(c.rpc).toHaveBeenLastCalledWith("delete_role", { p_tenant_id: "t-1", p_role_id: "r-9" });
  });

  it("puts a field's problem on the field", async () => {
    const c = client({
      data: null,
      error: { code: "22023", message: "name: another role is already called that" },
    });
    const result = await caught(
      createRole(c.client, "t-1", { name: "Owner", permissions: grants }),
    );
    expect(isAppError(result) && result.code).toBe("VALIDATION_FAILED");
    expect(isAppError(result) && result.message).toBe("Another role is already called that.");
    expect(isAppError(result) && result.details).toMatchObject({
      issues: [{ path: "name", message: "Another role is already called that." }],
    });
  });

  it("explains a role that can't be changed or deleted", async () => {
    const c = client({
      data: null,
      error: { code: "MZ029", message: "1 person holds this role; give them another role first" },
    });
    const result = await caught(deleteRole(c.client, "t-1", "r-9"));
    expect(isAppError(result) && result.code).toBe("CONFLICT");
    expect(isAppError(result) && result.message).toBe(
      "1 person holds this role; give them another role first.",
    );
  });

  it("refuses permissions the member doesn't hold", async () => {
    const c = client({
      data: null,
      error: { code: "42501", message: "you cannot grant permissions you do not hold" },
    });
    const result = await caught(updateRole(c.client, "t-1", "r-9", { permissions: grants }));
    expect(isAppError(result) && result.code).toBe("FORBIDDEN");
    expect(isAppError(result) && result.message).toBe(
      "You can't give a role permissions you don't have yourself.",
    );
    const missing = client({ data: null, error: { code: "P0002", message: "role not found" } });
    const gone = await caught(deleteRole(missing.client, "t-1", "r-0"));
    expect(isAppError(gone) && gone.code).toBe("NOT_FOUND");
  });
});
