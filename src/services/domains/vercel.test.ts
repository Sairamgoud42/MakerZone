import { beforeEach, describe, expect, it, vi } from "vitest";

import { DomainProviderError } from "./types";
import { createVercelProvider } from "./vercel";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

type Reply = { status?: number; body?: unknown };
type Route = (method: string, url: URL) => Reply | undefined;

/** A fetch that answers by method and path, and records each call. */
function fakeFetch(route: Route) {
  const calls: { method: string; url: URL; body: unknown; auth: string | null }[] = [];
  const fn = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    calls.push({
      method,
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.get("authorization"),
    });
    const reply = route(method, url) ?? { status: 404, body: { error: { code: "not_found" } } };
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), {
      status: reply.status ?? 200,
    });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const PROJECT = "prj_abc123";
const make = (route: Route, teamId?: string) => {
  const fake = fakeFetch(route);
  return {
    provider: createVercelProvider({
      token: "t".repeat(24),
      projectId: PROJECT,
      teamId,
      fetch: fake.fn,
    }),
    calls: fake.calls,
  };
};

const CONFIG = {
  misconfigured: true,
  recommendedIPv4: [
    { rank: 2, value: ["198.51.100.2"] },
    { rank: 1, value: ["198.51.100.1"] },
  ],
  recommendedCNAME: [{ rank: 1, value: "abc.vercel-dns-example.com." }],
};

beforeEach(() => vi.clearAllMocks());

describe("Vercel domain provider", () => {
  it("sends the token, and the team when there is one", async () => {
    const { provider, calls } = make(() => ({ body: CONFIG }), "team_xyz");
    await provider.records("book.glow.in");
    expect(calls[0].auth).toBe(`Bearer ${"t".repeat(24)}`);
    expect(calls[0].url.pathname).toBe("/v6/domains/book.glow.in/config");
    expect(calls[0].url.searchParams.get("projectIdOrName")).toBe(PROJECT);
    expect(calls[0].url.searchParams.get("teamId")).toBe("team_xyz");
  });

  it("records: the rank-1 recommended values, without the trailing dot", async () => {
    const { provider } = make(() => ({ body: CONFIG }));
    expect(await provider.records("book.glow.in")).toEqual({
      a: ["198.51.100.1"],
      cname: "abc.vercel-dns-example.com",
      apex: null,
    });
  });

  it("attach: adds it to the project, with any challenge Vercel asks for", async () => {
    const { provider, calls } = make((method, url) =>
      method === "POST" && url.pathname === `/v10/projects/${PROJECT}/domains`
        ? {
            body: {
              name: "book.glow.in",
              verified: false,
              verification: [
                { type: "TXT", domain: "_vercel.glow.in", value: "vc=1", reason: "x" },
              ],
            },
          }
        : undefined,
    );
    expect(await provider.attach("book.glow.in")).toEqual({
      challenges: [{ type: "TXT", domain: "_vercel.glow.in", value: "vc=1" }],
    });
    expect(calls[0].body).toEqual({ name: "book.glow.in" });
  });

  it("attach: already on this project is fine (409, then found)", async () => {
    const { provider } = make((method) =>
      method === "POST"
        ? { status: 409, body: { error: { code: "domain_already_in_use" } } }
        : { body: { name: "book.glow.in", verified: true } },
    );
    expect(await provider.attach("book.glow.in")).toEqual({ challenges: [] });
  });

  it("attach: says why when Vercel won't take the domain", async () => {
    const elsewhere = make((method) => (method === "POST" ? { status: 409, body: {} } : undefined));
    await expect(elsewhere.provider.attach("book.glow.in")).rejects.toThrow(
      /connected to another site on our hosting provider/,
    );
    const owned = make(() => ({ status: 403, body: { error: { code: "forbidden" } } }));
    await expect(owned.provider.attach("book.glow.in")).rejects.toThrow(
      /belongs to another account/,
    );
    const invalid = make(() => ({ status: 400, body: { error: { code: "invalid_domain" } } }));
    await expect(invalid.provider.attach("book.glow.in")).rejects.toThrow(/isn't valid/);
    const down = make(() => ({ status: 500, body: {} }));
    await expect(down.provider.attach("book.glow.in")).rejects.toBeInstanceOf(DomainProviderError);
    await expect(down.provider.attach("book.glow.in")).rejects.toThrow(
      /couldn't reach the hosting provider/,
    );
  });

  it("state: not on the project", async () => {
    const { provider } = make(() => undefined);
    expect(await provider.state("book.glow.in")).toMatchObject({
      attached: false,
      configured: false,
    });
  });

  it("state: asks Vercel to verify again, and reads the DNS config", async () => {
    const { provider, calls } = make((method, url) => {
      if (url.pathname.endsWith("/verify"))
        return { status: 400, body: { error: { code: "missing_txt" } } };
      if (url.pathname.startsWith("/v9/")) {
        return {
          body: {
            name: "book.glow.in",
            apexName: "glow.in",
            verified: false,
            verification: [{ type: "TXT", domain: "_vercel.glow.in", value: "vc=1" }],
          },
        };
      }
      return { body: { ...CONFIG, misconfigured: false } };
    });
    expect(await provider.state("book.glow.in")).toEqual({
      attached: true,
      verified: false,
      challenges: [{ type: "TXT", domain: "_vercel.glow.in", value: "vc=1" }],
      configured: true,
      records: { a: ["198.51.100.1"], cname: "abc.vercel-dns-example.com", apex: "glow.in" },
    });
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST", "GET"]);
  });

  it("state: verified and pointing here", async () => {
    const { provider, calls } = make((_method, url) =>
      url.pathname.startsWith("/v9/")
        ? { body: { name: "book.glow.in", apexName: "glow.in", verified: true } }
        : { body: { ...CONFIG, misconfigured: false } },
    );
    expect(await provider.state("book.glow.in")).toMatchObject({
      attached: true,
      verified: true,
      challenges: [],
      configured: true,
    });
    expect(calls.some((c) => c.url.pathname.endsWith("/verify"))).toBe(false);
  });

  it("detach: removes it; already gone is fine", async () => {
    const gone = make(() => undefined);
    await expect(gone.provider.detach("book.glow.in")).resolves.toBeUndefined();
    expect(gone.calls[0]).toMatchObject({ method: "DELETE" });
    expect(gone.calls[0].url.pathname).toBe(`/v9/projects/${PROJECT}/domains/book.glow.in`);
    const down = make(() => ({ status: 502 }));
    await expect(down.provider.detach("book.glow.in")).rejects.toBeInstanceOf(DomainProviderError);
  });
});
