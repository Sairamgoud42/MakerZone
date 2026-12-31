import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

import { findSiteBySlug, invalidateHostCache, resolveHost } from "./hostname-resolver";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
vi.mock("@/lib/env/public", () => ({
  publicEnv: {
    NEXT_PUBLIC_PLATFORM_DOMAIN: "makerzone.in",
    NEXT_PUBLIC_APP_URL: "https://app.makerzone.in",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  },
}));
vi.mock("@/lib/env/server", () => ({ serverEnv: { VERCEL_URL: "mz-abc.vercel.app" } }));

const row = {
  tenant_id: "t-1",
  slug: "glow",
  display_name: "Glow Salon",
  business_type: "salon",
  primary_colour: "#e11d48",
  theme: "system",
  primary_hostname: null,
};

beforeEach(() => {
  invalidateHostCache();
  rpc.mockReset();
});

describe("resolveHost", () => {
  it("serves platform hosts without a lookup", async () => {
    await expect(resolveHost("app.makerzone.in")).resolves.toMatchObject({ kind: "workspace" });
    await expect(resolveHost("mz-abc.vercel.app")).resolves.toMatchObject({ kind: "workspace" });
    await expect(resolveHost("admin.makerzone.in")).resolves.toMatchObject({ kind: "admin" });
    await expect(resolveHost("api.makerzone.in")).resolves.toMatchObject({ kind: "unknown" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("confirms a slug subdomain and caches it", async () => {
    rpc.mockResolvedValue({ data: row, error: null });
    const first = await resolveHost("glow.makerzone.in");
    await resolveHost("GLOW.makerzone.in:443");

    expect(first).toEqual({
      kind: "tenant",
      hostname: "glow.makerzone.in",
      site: {
        tenantId: "t-1",
        slug: "glow",
        displayName: "Glow Salon",
        businessType: "salon",
        primaryColour: "#e11d48",
        theme: "system",
        primaryHostname: null,
        logoVersion: null,
        faviconVersion: null,
      },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("public_site_by_slug", { p_slug: "glow" });
  });

  it("names the logo and favicon versions (Task 12.5)", async () => {
    rpc.mockResolvedValue({
      data: { ...row, logo_version: "0123456789ab", favicon_version: "ba9876543210" },
      error: null,
    });
    await expect(findSiteBySlug("glow")).resolves.toMatchObject({
      logoVersion: "0123456789ab",
      faviconVersion: "ba9876543210",
    });
  });

  it("looks custom domains up by hostname", async () => {
    rpc.mockResolvedValue({ data: row, error: null });
    await expect(resolveHost("www.glowsalon.com")).resolves.toMatchObject({ kind: "tenant" });
    expect(rpc).toHaveBeenCalledWith("public_site_by_hostname", {
      p_hostname: "www.glowsalon.com",
    });
  });

  it("answers unknown for a host with no business (and caches the miss)", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(resolveHost("nobody.makerzone.in")).resolves.toMatchObject({ kind: "unknown" });
    await resolveHost("nobody.makerzone.in");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the lookup fails, without caching the failure", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST000", message: "down" } });
    await expect(resolveHost("glow.makerzone.in")).resolves.toMatchObject({ kind: "unknown" });

    rpc.mockResolvedValueOnce({ data: row, error: null });
    await expect(resolveHost("glow.makerzone.in")).resolves.toMatchObject({ kind: "tenant" });
  });

  it("looks again after the cache is invalidated", async () => {
    rpc.mockResolvedValue({ data: row, error: null });
    await resolveHost("glow.makerzone.in");
    invalidateHostCache("slug:glow");
    await resolveHost("glow.makerzone.in");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("keeps a site for 60 s and a miss for 10 s, on the monotonic clock", async () => {
    let now = 1_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const wallClock = vi.spyOn(Date, "now");
    rpc.mockImplementation(async ({ p_slug }: { p_slug: string }) => ({
      data: p_slug === "glow" ? row : null,
      error: null,
    }));

    await resolveHost("glow.makerzone.in");
    await resolveHost("nobody.makerzone.in");
    now += 9_999;
    await resolveHost("glow.makerzone.in");
    await resolveHost("nobody.makerzone.in");
    expect(rpc).toHaveBeenCalledTimes(2);

    now += 2;
    await resolveHost("nobody.makerzone.in");
    expect(rpc).toHaveBeenCalledTimes(3);
    now += 50_000;
    await resolveHost("glow.makerzone.in");
    expect(rpc).toHaveBeenCalledTimes(4);
    // Reading the wall clock while a page prerenders is a Next.js error.
    expect(wallClock).not.toHaveBeenCalled();
    clock.mockRestore();
    wallClock.mockRestore();
  });
});
