import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { listMemberSecurity, listSignInActivity } from "./security";

const client = (reply: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(reply);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

describe("account security (Task 11.9)", () => {
  it("lists the member's own sign-in activity", async () => {
    const c = client({
      data: [
        {
          event: "login_failed",
          occurred_at: "2026-12-29T10:00:00+00:00",
          ip: "203.0.113.9",
          user_agent: null,
        },
      ],
      error: null,
    });
    await expect(listSignInActivity(c.client, 10)).resolves.toEqual([
      {
        event: "login_failed",
        occurredAt: "2026-12-29T10:00:00+00:00",
        ip: "203.0.113.9",
        userAgent: null,
      },
    ]);
    expect(c.rpc).toHaveBeenCalledWith("my_sign_in_activity", { p_limit: 10 });
  });

  it("says which members use an authenticator", async () => {
    const c = client({
      data: [
        { member_id: "m-1", mfa_enabled: true },
        { member_id: "m-2", mfa_enabled: false },
      ],
      error: null,
    });
    const security = await listMemberSecurity(c.client, "t-1");
    expect(security.get("m-1")).toBe(true);
    expect(security.get("m-2")).toBe(false);
    expect(c.rpc).toHaveBeenCalledWith("member_security", { p_tenant_id: "t-1" });
  });

  it("asks for the code when the session hasn't passed it", async () => {
    const c = client({
      data: null,
      error: { code: "MZ030", message: "verify with your authenticator app first" },
    });
    await expect(listMemberSecurity(c.client, "t-1")).rejects.toMatchObject({
      code: "MFA_REQUIRED",
    });
    const odd = client({ data: [{ event: "dance" }], error: null });
    await expect(listSignInActivity(odd.client)).rejects.toMatchObject({ code: "INTERNAL" });
  });
});
