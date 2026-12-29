import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSupabaseAdminClient } from "@/lib/supabase/admin";

import { recordAuthEvent } from "./auth-events";
import { assertSignInAllowed } from "./sign-in-guard";

vi.mock("./auth-events", () => ({ recordAuthEvent: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: vi.fn() }));

const rpc = vi.fn();
const meta = { ip: "203.0.113.9" };

beforeEach(() => {
  rpc.mockReset();
  vi.mocked(recordAuthEvent).mockReset();
  vi.mocked(getSupabaseAdminClient).mockReturnValue({ rpc } as never);
});

describe("assertSignInAllowed (Task 11.9)", () => {
  it("lets sign-in go ahead below the limits", async () => {
    rpc.mockResolvedValue({ data: { email: 4, ip: 19 }, error: null });
    await expect(assertSignInAllowed("a@b.co", meta)).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith("login_failures", { p_email: "a@b.co", p_ip: "203.0.113.9" });
    expect(recordAuthEvent).not.toHaveBeenCalled();
  });

  it("pauses an address after 5 failures", async () => {
    rpc.mockResolvedValue({ data: { email: 5, ip: 5 }, error: null });
    await expect(assertSignInAllowed("a@b.co", meta)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      message: "Too many failed sign-ins. Try again in 15 minutes, or reset your password.",
    });
    expect(recordAuthEvent).toHaveBeenCalledWith("login_locked", { email: "a@b.co" }, meta);
  });

  it("and an IP after 20, whatever the address", async () => {
    rpc.mockResolvedValue({ data: { email: 0, ip: 20 }, error: null });
    await expect(assertSignInAllowed("new@b.co", meta)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("never locks everyone out when the check itself fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "down" } });
    await expect(assertSignInAllowed("a@b.co", meta)).resolves.toBeUndefined();
    rpc.mockResolvedValue({ data: { surprise: true }, error: null });
    await expect(assertSignInAllowed("a@b.co", meta)).resolves.toBeUndefined();
  });
});
