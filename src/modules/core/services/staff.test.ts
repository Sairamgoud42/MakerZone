import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createStaff, getStaff, listStaff, updateStaff } from "./staff";

const row = (over: Record<string, unknown> = {}) => ({
  id: "s-1",
  display_name: "Asha",
  phone_e164: null,
  email: null,
  designation: "Stylist",
  colour: "#7c3aed",
  is_bookable: true,
  is_active: true,
  tenant_user_id: null,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  staff_branches: [{ branch_id: "b-2" }, { branch_id: "b-1" }],
  ...over,
});

function client({
  rows = [row()] as unknown[],
  rpc = { data: null as unknown, error: null as unknown },
} = {}) {
  const calls: [string, ...unknown[]][] = [];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order"]) {
    query[method] = vi.fn((...args: unknown[]) => {
      calls.push([method, ...args]);
      return query;
    });
  }
  query.maybeSingle = vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null });
  // Awaiting the builder (list) resolves to all rows.
  query.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    calls,
    rpc: rpcFn,
    client: { from: vi.fn(() => query), rpc: rpcFn } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("listStaff", () => {
  it("maps rows with sorted branch ids and hides former staff by default", async () => {
    const c = client();
    const staff = await listStaff(c.client, "t-1", { includeInactive: false });
    expect(staff).toEqual([
      expect.objectContaining({ id: "s-1", displayName: "Asha", branchIds: ["b-1", "b-2"] }),
    ]);
    expect(c.calls).toContainEqual(["eq", "is_active", true]);
  });

  it("filters by branch", async () => {
    const c = client({ rows: [row(), row({ id: "s-2", staff_branches: [{ branch_id: "b-3" }] })] });
    const staff = await listStaff(c.client, "t-1", { includeInactive: true, branchId: "b-3" });
    expect(staff.map((s) => s.id)).toEqual(["s-2"]);
    expect(c.calls).not.toContainEqual(["eq", "is_active", true]);
  });
});

describe("getStaff", () => {
  it("is NOT_FOUND when RLS hides the profile", async () => {
    await rejectsWith(
      getStaff(client({ rows: [] }).client, "t-1", "s-1"),
      (e) => e.code === "NOT_FOUND",
    );
  });
});

describe("writes", () => {
  it("sends snake_case columns, keeping null to clear", async () => {
    const c = client({ rpc: { data: "s-new", error: null } });
    expect(
      await createStaff(c.client, "t-1", {
        displayName: "Asha",
        branchIds: ["b-1"],
        isBookable: true,
        tenantUserId: null,
      }),
    ).toBe("s-new");
    expect(c.rpc).toHaveBeenCalledWith("create_staff", {
      p_tenant_id: "t-1",
      p_data: {
        display_name: "Asha",
        branch_ids: ["b-1"],
        is_bookable: true,
        tenant_user_id: null,
      },
    });
  });

  it("explains a branch-scope refusal", async () => {
    const c = client({
      rpc: {
        data: null,
        error: { code: "42501", message: "you can only manage staff of your own branches" },
      },
    });
    await rejectsWith(
      updateStaff(c.client, "s-1", { designation: "Senior" }),
      (e) =>
        e.code === "FORBIDDEN" && e.message === "You can only manage staff of your own branches.",
    );
  });

  it("puts a branch problem on the branch field", async () => {
    const c = client({
      rpc: { data: null, error: { code: "22023", message: "choose at least one branch" } },
    });
    await rejectsWith(
      updateStaff(c.client, "s-1", { branchIds: ["b-1"] }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        JSON.stringify(e.details) ===
          JSON.stringify({
            issues: [{ path: "branchIds", message: "Choose at least one branch." }],
          }),
    );
  });

  it("reports a login that already has a profile on its field", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "staff_tenant_user_key"',
        },
      },
    });
    await rejectsWith(
      updateStaff(c.client, "s-1", { tenantUserId: "m-1" }),
      (e) => e.code === "CONFLICT" && e.message === "This team member already has a staff profile.",
    );
  });
});
