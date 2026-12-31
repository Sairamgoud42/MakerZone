import { beforeEach, describe, expect, it, vi } from "vitest";

import { createLiveChecks } from "./checks";

const resolveTxt = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolveTxt = resolveTxt;
  },
}));

const dnsError = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => resolveTxt.mockReset());

describe("txtHas", () => {
  const checks = createLiveChecks();

  it("finds the value among the TXT records, joining long ones", async () => {
    resolveTxt.mockResolvedValue([["v=spf1 -all"], ["mz-verify-", "abc"]]);
    expect(await checks.txtHas("_makerzone-verify.book.glow.in", "mz-verify-abc")).toBe(true);
    expect(await checks.txtHas("_makerzone-verify.book.glow.in", "mz-verify-xyz")).toBe(false);
  });

  it("no record is false; a DNS failure is null (we couldn't ask)", async () => {
    resolveTxt.mockRejectedValueOnce(dnsError("ENOTFOUND"));
    expect(await checks.txtHas("x.glow.in", "v")).toBe(false);
    resolveTxt.mockRejectedValueOnce(dnsError("ENODATA"));
    expect(await checks.txtHas("x.glow.in", "v")).toBe(false);
    resolveTxt.mockRejectedValueOnce(dnsError("ETIMEOUT"));
    expect(await checks.txtHas("x.glow.in", "v")).toBeNull();
    resolveTxt.mockRejectedValueOnce(dnsError("ESERVFAIL"));
    expect(await checks.txtHas("x.glow.in", "v")).toBeNull();
  });
});

describe("https", () => {
  const withFetch = (impl: () => Promise<Response>) => {
    const fn = vi.fn<typeof fetch>(impl);
    return { fn, checks: createLiveChecks({ fetch: fn }) };
  };

  it("is true when the domain answers as this app's health check", async () => {
    const { fn, checks } = withFetch(async () => Response.json({ status: "ok" }));
    expect(await checks.https("book.glow.in")).toBe(true);
    expect(fn.mock.calls[0][0]).toBe("https://book.glow.in/api/health");
    expect(fn.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("is false for another site, an error, a redirect or no connection (a bad certificate)", async () => {
    expect(await withFetch(async () => Response.json({ ok: true })).checks.https("a.in")).toBe(
      false,
    );
    expect(
      await withFetch(async () => new Response("<html>", { status: 200 })).checks.https("a.in"),
    ).toBe(false);
    expect(
      await withFetch(async () => new Response(null, { status: 404 })).checks.https("a.in"),
    ).toBe(false);
    expect(
      await withFetch(
        async () => new Response(null, { status: 308, headers: { location: "/" } }),
      ).checks.https("a.in"),
    ).toBe(false);
    expect(
      await withFetch(async () => {
        throw new TypeError("fetch failed: certificate has expired");
      }).checks.https("a.in"),
    ).toBe(false);
  });
});
