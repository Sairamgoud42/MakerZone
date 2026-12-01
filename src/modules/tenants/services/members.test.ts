import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { listMembers, setMemberStatus } from "./members";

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

const row = {
  id: "m-1",
  user_id: "u-1",
  email: "deepa@example.com",
  full_name: "Deepa",
  status: "active",
  is_owner: false,
  all_branches: false,
  branch_ids: ["b-1"],
  roles: [{ id: "r-1", key: "staff", name: "Staff" }],
  joined_at: "2026-12-01T10:00:00Z",
  last_sign_in_at: null,
  is_self: false,
};

describe("listMembers", () => {
  it("returns members in camelCase", async () => {
    const c = client({ data: [row], error: null });
    const [member] = await listMembers(c.client, "t-1");
    expect(c.rpc).toHaveBeenCalledWith("list_members", {
      p_tenant_id: "t-1",
      p_include_removed: false,
    });
    expect(member).toMatchObject({
      userId: "u-1",
      fullName: "Deepa",
      branchIds: ["b-1"],
      roles: [{ key: "staff" }],
      lastSignInAt: null,
    });
  });

  it("refuses an unexpected shape", async () => {
    const error = await caught(listMembers(client({ data: [{ id: 1 }], error: null }).client, "t"));
    expect(isAppError(error) && error.code).toBe("INTERNAL");
  });
});

describe("setMemberStatus", () => {
  it("sends the status", async () => {
    const c = client({ data: null, error: null });
    await setMemberStatus(c.client, "m-1", "suspended");
    expect(c.rpc).toHaveBeenCalledWith("set_member_status", {
      p_member_id: "m-1",
      p_status: "suspended",
    });
  });

  it.each([
    ["the owner cannot be deactivated", "The owner cannot be deactivated."],
    ["you cannot deactivate yourself", "You cannot deactivate yourself."],
    ["this member is removed", "This member cannot be changed."],
  ])("explains MZ015: %s", async (message, expected) => {
    const c = client({ data: null, error: { code: "MZ015", message } });
    const error = await caught(setMemberStatus(c.client, "m-1", "suspended"));
    expect(isAppError(error) && [error.code, error.message]).toEqual(["CONFLICT", expected]);
  });

  it("reports the user limit with the number", async () => {
    const c = client({
      data: null,
      error: { code: "MZ016", message: "limit", details: '{"metric" : "users", "limit" : 3}' },
    });
    const error = await caught(setMemberStatus(c.client, "m-1", "active"));
    expect(isAppError(error) && error.code).toBe("QUOTA_EXCEEDED");
    expect(isAppError(error) && error.message).toMatch(/allows 3 active users/);
  });
});
