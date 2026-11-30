import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { createBranch, getBranch, updateBranch } from "./branches";

const row = {
  id: "b-1",
  tenant_id: "t-1",
  name: "North",
  code: "NORTH",
  address: {},
  gstin: null,
  state_code: null,
  timezone: null,
  phone: null,
  email: null,
  working_hours: {},
  is_default: false,
  is_active: true,
  created_at: "2026-11-30T10:00:00Z",
  updated_at: "2026-11-30T10:00:00Z",
};

/** A client whose rpc() returns `rpcResult` and whose branch lookup returns `row`. */
function client(rpcResult: { data: unknown; error: unknown }, found: unknown = row) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: found, error: null }),
  };
  const rpc = vi.fn().mockResolvedValue(rpcResult);
  return {
    rpc,
    query,
    client: { rpc, from: vi.fn().mockReturnValue(query) } as unknown as SupabaseClient<Database>,
  };
}

describe("createBranch", () => {
  it("sends snake_case fields, leaves out unset ones, and returns the branch", async () => {
    const c = client({ data: "b-1", error: null });
    const branch = await createBranch(c.client, "t-1", {
      name: "North",
      code: "NORTH",
      stateCode: null,
      workingHours: { mon: [{ open: "09:00", close: "18:00" }] },
    });
    expect(c.rpc).toHaveBeenCalledWith("create_branch", {
      p_tenant_id: "t-1",
      p_branch: {
        name: "North",
        code: "NORTH",
        state_code: null,
        working_hours: { mon: [{ open: "09:00", close: "18:00" }] },
      },
    });
    expect(branch).toMatchObject({ id: "b-1", tenantId: "t-1", isDefault: false });
  });

  it("reports the plan limit as QUOTA_EXCEEDED with the limit", async () => {
    const c = client({
      data: null,
      error: { code: "MZ012", message: "limit", details: '{"metric" : "branches", "limit" : 2}' },
    });
    await expect(createBranch(c.client, "t-1", { name: "N", code: "N" })).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
      message: "Your plan allows 2 active branches. Upgrade to add more.",
      details: { metric: "branches", limit: 2 },
    });
  });

  it("puts a taken code on the code field", async () => {
    const c = client({
      data: null,
      error: {
        code: "23505",
        message:
          'duplicate key value violates unique constraint "tenant_branches_tenant_id_code_key"',
      },
    });
    await expect(createBranch(c.client, "t-1", { name: "N", code: "N" })).rejects.toMatchObject({
      code: "CONFLICT",
      details: { issues: [expect.objectContaining({ path: "code" })] },
    });
  });

  it.each([
    ["42501", "FORBIDDEN"],
    ["MZ005", "FORBIDDEN"],
    ["22023", "VALIDATION_FAILED"],
    ["28000", "UNAUTHENTICATED"],
  ])("maps %s to %s", async (sqlstate, code) => {
    const c = client({ data: null, error: { code: sqlstate, message: "x" } });
    await expect(createBranch(c.client, "t-1", { name: "N", code: "N" })).rejects.toMatchObject({
      code,
    });
  });
});

describe("updateBranch", () => {
  it("sends only the changes", async () => {
    const c = client({ data: null, error: null });
    await updateBranch(c.client, "b-1", { isDefault: true, phone: null });
    expect(c.rpc).toHaveBeenCalledWith("update_branch", {
      p_branch_id: "b-1",
      p_changes: { phone: null, is_default: true },
    });
  });

  it.each([
    ["P0002", "NOT_FOUND"],
    ["MZ011", "VALIDATION_FAILED"],
    ["MZ013", "CONFLICT"],
  ])("maps %s to %s", async (sqlstate, code) => {
    const c = client({ data: null, error: { code: sqlstate, message: "x" } });
    await expect(updateBranch(c.client, "b-1", { isActive: false })).rejects.toMatchObject({
      code,
    });
  });
});

describe("getBranch", () => {
  it("is NOT_FOUND outside the caller's businesses", async () => {
    const c = client({ data: null, error: null }, null);
    await expect(getBranch(c.client, "b-9")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
