import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));

import { takeRateLimits } from ".";

const LIMIT = { bucket: "portal.book.ip", key: "t-1:203.0.113.7", windowSeconds: 3600, max: 10 };

beforeEach(() => rpc.mockReset());

describe("takeRateLimits", () => {
  it("counts the request against each limit", async () => {
    rpc.mockResolvedValue({ data: 0, error: null });
    await expect(takeRateLimits([LIMIT])).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith("take_rate_limits", {
      p_limits: [
        { bucket: "portal.book.ip", key: "t-1:203.0.113.7", window_seconds: 3600, max: 10 },
      ],
    });
  });

  it("asks nothing for no limits", async () => {
    await takeRateLimits([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is RATE_LIMITED with the wait when one is over", async () => {
    rpc.mockResolvedValue({ data: 1500, error: null });
    await expect(takeRateLimits([LIMIT])).rejects.toMatchObject({
      code: "RATE_LIMITED",
      message: "Too many requests. Try again in 25 minutes.",
      details: { retryAfterSeconds: 1500 },
    });
    rpc.mockResolvedValue({ data: 30, error: null });
    await expect(takeRateLimits([LIMIT])).rejects.toMatchObject({
      message: "Too many requests. Try again in a minute.",
    });
  });

  it("fails as INTERNAL when the database can't count", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    await expect(takeRateLimits([LIMIT])).rejects.toMatchObject({ code: "INTERNAL" });
  });
});
