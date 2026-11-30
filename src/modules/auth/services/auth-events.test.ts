import { describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

import { recordAuthEvent } from "./auth-events";

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: vi.fn() }));

function adminWithRpc(rpc: ReturnType<typeof vi.fn>) {
  vi.mocked(getSupabaseAdminClient).mockReturnValue({ rpc } as never);
}

describe("recordAuthEvent", () => {
  it("calls record_auth_event with the subject and request meta", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    adminWithRpc(rpc);

    await recordAuthEvent(
      "login",
      { userId: "u1", email: "a@b.co" },
      { ip: "203.0.113.7", userAgent: "UA", requestId: "req-1" },
    );

    expect(rpc).toHaveBeenCalledWith("record_auth_event", {
      p_event: "login",
      p_user_id: "u1",
      p_email: "a@b.co",
      p_tenant_id: undefined,
      p_ip: "203.0.113.7",
      p_user_agent: "UA",
      p_request_id: "req-1",
    });
  });

  it("never throws: a failed write is logged and the auth flow continues", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    adminWithRpc(vi.fn().mockResolvedValue({ error: { message: "db down" } }));
    await expect(recordAuthEvent("logout", { userId: "u1" })).resolves.toBeUndefined();

    adminWithRpc(vi.fn().mockRejectedValue(new Error("network")));
    await expect(recordAuthEvent("logout", { userId: "u1" })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
