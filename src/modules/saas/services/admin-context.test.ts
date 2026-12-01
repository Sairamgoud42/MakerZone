import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAdminContext, getAdminPageState } from "./admin-context";

const rpc = vi.hoisted(() => vi.fn());
const claims = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));

vi.mock("@/lib/supabase/request", () => ({
  createAuthenticatedClient: vi.fn(async () => ({
    client: { rpc },
    userId: "u-1",
    email: "admin@example.com",
  })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    rpc,
    auth: { getClaims: async () => ({ data: claims.value ? { claims: claims.value } : null }) },
  })),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const admin = (over: Record<string, unknown> = {}) => ({
  data: { role: "super_admin", mfa_required: true, mfa_passed: true, aal: "aal2", ...over },
  error: null,
});
const request = () => new Request("http://localhost/api/v1/admin/me");

beforeEach(() => {
  rpc.mockReset();
  claims.value = { sub: "u-1", email: "admin@example.com" };
});

describe("getAdminContext (API)", () => {
  it("lets a verified platform admin in", async () => {
    rpc.mockResolvedValue(admin());
    await expect(getAdminContext(request())).resolves.toMatchObject({
      userId: "u-1",
      role: "super_admin",
    });
    expect(rpc).toHaveBeenCalledWith("my_platform_admin");
  });

  it("hides the admin API from everyone else", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(getAdminContext(request())).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("asks for MFA before anything else", async () => {
    rpc.mockResolvedValue(admin({ mfa_passed: false, aal: "aal1" }));
    await expect(getAdminContext(request())).rejects.toMatchObject({ code: "MFA_REQUIRED" });
  });

  it("does not ask for MFA when it is not required", async () => {
    rpc.mockResolvedValue(admin({ mfa_required: false, mfa_passed: false }));
    await expect(getAdminContext(request())).resolves.toMatchObject({ role: "super_admin" });
  });

  it("limits routes to the given roles", async () => {
    rpc.mockResolvedValue(admin({ role: "support_admin" }));
    await expect(getAdminContext(request(), { roles: ["super_admin"] })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("getAdminPageState (pages)", () => {
  it.each([
    [null, null, "signed_out"],
    [{ sub: "u-1" }, { data: null, error: null }, "not_admin"],
    [{ sub: "u-1" }, admin({ mfa_passed: false }), "needs_mfa"],
    [{ sub: "u-1" }, admin(), "ok"],
  ])("%o + %o → %s", async (who, record, status) => {
    claims.value = who;
    rpc.mockResolvedValue(record);
    await expect(getAdminPageState()).resolves.toMatchObject({ status });
  });
});
