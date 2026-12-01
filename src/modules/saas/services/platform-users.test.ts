import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import {
  addPlatformUser,
  listPlatformUsers,
  resetPlatformUserMfa,
  updatePlatformUser,
} from "./platform-users";

const mfa = vi.hoisted(() => ({ listFactors: vi.fn(), deleteFactor: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdminClient: () => ({ auth: { admin: { mfa } } }),
}));

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

beforeEach(() => {
  mfa.listFactors.mockReset();
  mfa.deleteFactor.mockReset();
});

describe("listPlatformUsers", () => {
  it("maps admins", async () => {
    const c = client({
      data: [
        {
          user_id: "u-1",
          email: "p@example.com",
          role: "super_admin",
          is_active: true,
          mfa_required: true,
          mfa_enrolled: true,
          last_sign_in_at: null,
          created_at: "2026-12-01T00:00:00Z",
          added_by_email: null,
          deactivated_at: null,
          is_me: true,
        },
      ],
      error: null,
    });
    await expect(listPlatformUsers(c.client)).resolves.toEqual([
      expect.objectContaining({
        userId: "u-1",
        role: "super_admin",
        mfaEnrolled: true,
        isMe: true,
      }),
    ]);
  });
});

describe("addPlatformUser / updatePlatformUser", () => {
  it.each([
    ["P0002", "NOT_FOUND"],
    ["MZ006", "CONFLICT"],
    ["MZ011", "VALIDATION_FAILED"],
    ["23514", "CONFLICT"],
  ])("maps %s to %s", async (sqlstate, code) => {
    const c = client({
      data: null,
      error: { code: sqlstate, message: "no user with the email x" },
    });
    await expect(
      addPlatformUser(c.client, { email: "x@example.com", role: "support_admin", reason: "Hire" }),
    ).rejects.toMatchObject({ code });
  });

  it("sends only what changes", async () => {
    const c = client({ data: null, error: null });
    await updatePlatformUser(c.client, "u-2", { isActive: false, reason: "Left" });
    expect(c.rpc).toHaveBeenCalledWith("admin_update_platform_user", {
      p_user_id: "u-2",
      p_role: undefined,
      p_is_active: false,
      p_reason: "Left",
    });
  });
});

describe("resetPlatformUserMfa", () => {
  it("checks and records first, then removes every factor", async () => {
    const c = client({ data: null, error: null });
    mfa.listFactors.mockResolvedValue({
      data: { factors: [{ id: "f-1" }, { id: "f-2" }] },
      error: null,
    });
    mfa.deleteFactor.mockResolvedValue({ data: {}, error: null });

    await expect(resetPlatformUserMfa(c.client, "u-2", "Lost phone")).resolves.toBe(2);
    expect(c.rpc).toHaveBeenCalledWith("admin_reset_platform_user_mfa", {
      p_user_id: "u-2",
      p_reason: "Lost phone",
    });
    expect(mfa.deleteFactor).toHaveBeenCalledWith({ id: "f-1", userId: "u-2" });
    expect(mfa.deleteFactor).toHaveBeenCalledWith({ id: "f-2", userId: "u-2" });
  });

  it("removes nothing when the database refuses", async () => {
    const c = client({
      data: null,
      error: { code: "MZ011", message: "you cannot reset your own authenticator" },
    });
    await expect(resetPlatformUserMfa(c.client, "u-1", "Lost")).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(mfa.listFactors).not.toHaveBeenCalled();
  });
});
