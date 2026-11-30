import { describe, expect, it } from "vitest";

import { classifyHost, hostsOf, normaliseHostname } from "./hostname";

const prod = { platformDomain: "makerzone.in", workspaceHosts: ["app.makerzone.in"] };
const dev = { platformDomain: "localhost", workspaceHosts: ["localhost"] };

describe("normaliseHostname", () => {
  it.each([
    ["Glow.MakerZone.in:443", "glow.makerzone.in"],
    ["glow.makerzone.in.", "glow.makerzone.in"],
    ["bücher.example", "xn--bcher-kva.example"],
    ["localhost:3000", "localhost"],
  ])("%s → %s", (host, expected) => {
    expect(normaliseHostname(host)).toBe(expected);
  });

  it.each([null, "", "a b", "user@evil.com", "[::1]:3000", "x".repeat(254)])(
    "rejects %j",
    (host) => {
      expect(normaliseHostname(host)).toBeNull();
    },
  );
});

describe("classifyHost", () => {
  it.each([
    ["app.makerzone.in", "workspace"],
    ["admin.makerzone.in", "admin"],
    ["makerzone.in", "marketing"],
    ["www.makerzone.in", "marketing"],
    ["help.makerzone.in", "marketing"],
    ["api.makerzone.in", "unknown"],
    ["shop.makerzone.in", "unknown"],
    ["a.b.makerzone.in", "unknown"],
    ["ab.makerzone.in", "unknown"],
    ["glow--x.makerzone.in", "unknown"],
    ["localhost", "unknown"],
    ["127.0.0.1", "custom-domain"], // looked up, never matches a verified domain
  ])("%s is %s", (host, kind) => {
    expect(classifyHost(host, prod).kind).toBe(kind);
  });

  it("reads a business slug", () => {
    expect(classifyHost("Glow-Salon.makerzone.in", prod)).toEqual({
      kind: "tenant-slug",
      hostname: "glow-salon.makerzone.in",
      slug: "glow-salon",
    });
  });

  it("treats other domains as custom domains (looked up)", () => {
    expect(classifyHost("www.glowsalon.com", prod)).toEqual({
      kind: "custom-domain",
      hostname: "www.glowsalon.com",
    });
  });

  it("works on localhost in development", () => {
    expect(classifyHost("localhost:3000", dev).kind).toBe("workspace");
    expect(classifyHost("app.localhost:3000", dev).kind).toBe("workspace");
    expect(classifyHost("glow.localhost:3000", dev)).toMatchObject({ slug: "glow" });
    expect(classifyHost("foo.bar.localhost", dev).kind).toBe("unknown");
  });

  it("serves Vercel deployment hosts as the workspace", () => {
    const config = {
      ...prod,
      workspaceHosts: hostsOf(["https://app.makerzone.in", "mz-git-x.vercel.app"]),
    };
    expect(classifyHost("mz-git-x.vercel.app", config).kind).toBe("workspace");
    expect(classifyHost("other.vercel.app", config).kind).toBe("custom-domain");
  });

  it("does not trust garbage", () => {
    expect(classifyHost("evil.com@glow.makerzone.in", prod).kind).toBe("unknown");
    expect(classifyHost(null, prod).kind).toBe("unknown");
  });
});
