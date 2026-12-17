import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));

import { logger } from "@/lib/logger";

import { checkUsageAlerts } from "./usage-alerts";

describe("checkUsageAlerts", () => {
  beforeEach(() => {
    rpc.mockReset();
    vi.restoreAllMocks();
  });

  it("runs the check and logs what changed", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    const run = { checked: 12, raised: 2, resolved: 1, notified: 1 };
    rpc.mockResolvedValue({ data: run, error: null });

    await expect(checkUsageAlerts()).resolves.toEqual(run);
    expect(rpc).toHaveBeenCalledWith("check_usage_alerts");
    expect(info).toHaveBeenCalledWith("usage alerts checked", run);
  });

  it("stays quiet when nothing changed", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    rpc.mockResolvedValue({
      data: { checked: 12, raised: 0, resolved: 0, notified: 0 },
      error: null,
    });

    await expect(checkUsageAlerts()).resolves.toMatchObject({ checked: 12, raised: 0 });
    expect(info).not.toHaveBeenCalled();
  });

  it("throws a database error", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "permission denied" } });
    await expect(checkUsageAlerts()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
