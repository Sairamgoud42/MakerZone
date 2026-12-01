import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

import { getPlatformNotice, setSetting } from "./settings";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));

const client = (result: { data: unknown; error: unknown }) => {
  const call = vi.fn().mockResolvedValue(result);
  return { call, client: { rpc: call } as unknown as SupabaseClient<Database> };
};

beforeEach(() => rpc.mockReset());

describe("setSetting", () => {
  it("checks the value before saving it", async () => {
    const c = client({ data: null, error: null });
    await setSetting(c.client, "support.email", " help@example.com ", "Support inbox");
    expect(c.call).toHaveBeenCalledWith("admin_set_setting", {
      p_key: "support.email",
      p_value: "help@example.com",
      p_reason: "Support inbox",
    });
  });

  it("refuses a bad value without calling the database", async () => {
    const c = client({ data: null, error: null });
    await expect(setSetting(c.client, "billing.gst_rate_percent", 150, "Typo")).rejects.toThrow();
    expect(c.call).not.toHaveBeenCalled();
  });

  it("maps a database refusal", async () => {
    const c = client({ data: null, error: { code: "42501", message: "Super Admins only" } });
    await expect(setSetting(c.client, "support.phone", null, "Remove")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("getPlatformNotice", () => {
  it("returns the banner", async () => {
    rpc.mockResolvedValue({
      data: { message: "Maintenance tonight", level: "warning" },
      error: null,
    });
    await expect(getPlatformNotice()).resolves.toEqual({
      message: "Maintenance tonight",
      level: "warning",
    });
  });

  it("returns null when there is none, or when it cannot be read", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(getPlatformNotice()).resolves.toBeNull();

    vi.spyOn(logger, "warn").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "missing" } });
    await expect(getPlatformNotice()).resolves.toBeNull();
  });
});
