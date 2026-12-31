import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { proxy } from "@/proxy";

const resolveHost = vi.hoisted(() => vi.fn());
const forwarded = vi.hoisted(() => ({ headers: null as Headers | null }));
vi.mock("@/modules/tenants/server", () => ({ resolveHost }));
vi.mock("@/lib/supabase/session", () => ({
  refreshSession: vi.fn(async (_request: unknown, headers: Headers, rewriteTo?: URL) => {
    forwarded.headers = headers;
    return rewriteTo ? NextResponse.rewrite(rewriteTo) : NextResponse.next();
  }),
}));

const request = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://app.makerzone.in${path}`, { headers });

const site = { tenantId: "t-1", slug: "glow" };

beforeEach(() => {
  forwarded.headers = null;
});

describe("proxy (header tampering)", () => {
  it("drops spoofed context headers and sets its own", async () => {
    resolveHost.mockResolvedValue({ kind: "workspace", hostname: "app.makerzone.in" });
    await proxy(
      request("/", { "x-mz-host-kind": "tenant", "x-mz-site-tenant-id": "someone-else" }),
    );
    expect(forwarded.headers?.get("x-mz-host-kind")).toBe("workspace");
    expect(forwarded.headers?.has("x-mz-site-tenant-id")).toBe(false);
  });

  it("answers 404 for an unknown host", async () => {
    resolveHost.mockResolvedValue({ kind: "unknown", hostname: "evil.example" });
    const response = await proxy(request("/"));
    expect(response.status).toBe(404);
    expect(forwarded.headers).toBeNull();
  });

  it("rewrites a business host to its site", async () => {
    resolveHost.mockResolvedValue({ kind: "tenant", hostname: "glow.makerzone.in", site });
    const response = await proxy(request("/book"));
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "http://app.makerzone.in/sites/glow/book",
    );
  });

  it("keeps /sites unreachable on platform hosts", async () => {
    resolveHost.mockResolvedValue({ kind: "workspace", hostname: "app.makerzone.in" });
    expect((await proxy(request("/sites/glow"))).status).toBe(404);
  });
});

describe("proxy (admin host)", () => {
  const adminHost = { kind: "admin", hostname: "admin.makerzone.in" };
  const adminRequest = (path: string) => new NextRequest(`http://admin.makerzone.in${path}`);

  it("serves the portal from /super-admin", async () => {
    resolveHost.mockResolvedValue(adminHost);
    const response = await proxy(adminRequest("/mfa"));
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "http://admin.makerzone.in/super-admin/mfa",
    );
    expect(forwarded.headers?.get("x-mz-host-kind")).toBe("admin");
  });

  it.each(["/login", "/api/v1/admin/me", "/auth/confirm", "/forgot-password", "/legal/terms"])(
    "serves %s as it is",
    async (path) => {
      resolveHost.mockResolvedValue(adminHost);
      const response = await proxy(adminRequest(path));
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    },
  );

  it("serves the legal pages as they are on the help host too (Task 12.8)", async () => {
    resolveHost.mockResolvedValue({ kind: "marketing", hostname: "help.makerzone.in" });
    const help = (path: string) => proxy(new NextRequest(`http://help.makerzone.in${path}`));
    expect((await help("/legal/privacy")).headers.get("x-middleware-rewrite")).toBeNull();
    expect((await help("/billing")).headers.get("x-middleware-rewrite")).toBe(
      "http://help.makerzone.in/help/billing",
    );
  });

  it("keeps /super-admin unreachable from other hosts", async () => {
    resolveHost.mockResolvedValue({ kind: "workspace", hostname: "app.makerzone.in" });
    expect((await proxy(request("/super-admin"))).status).toBe(404);
  });
});

describe("proxy (main custom domain, Task 12.4)", () => {
  const withMain = { ...site, primaryHostname: "book.glow.in" };
  const siteRequest = (path: string, init: { method?: string; host?: string } = {}) =>
    new NextRequest(`https://glow.makerzone.in${path}`, {
      method: init.method ?? "GET",
      headers: { host: init.host ?? "glow.makerzone.in" },
    });

  it("sends page visits on the free address to the main domain, for an hour", async () => {
    resolveHost.mockResolvedValue({
      kind: "tenant",
      hostname: "glow.makerzone.in",
      site: withMain,
    });
    const response = await proxy(siteRequest("/book?service=cut"));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://book.glow.in/book?service=cut");
    expect(response.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(response.headers.get("x-request-id")).toBeTruthy();
  });

  it("serves the main domain itself, API calls and form posts where they arrive", async () => {
    resolveHost.mockResolvedValue({ kind: "tenant", hostname: "book.glow.in", site: withMain });
    expect((await proxy(siteRequest("/book", { host: "book.glow.in" }))).status).toBe(200);

    resolveHost.mockResolvedValue({
      kind: "tenant",
      hostname: "glow.makerzone.in",
      site: withMain,
    });
    expect((await proxy(siteRequest("/api/v1/public/site"))).status).toBe(200);
    expect((await proxy(siteRequest("/book", { method: "POST" }))).status).toBe(200);
  });

  it("keeps the port in local development", async () => {
    resolveHost.mockResolvedValue({
      kind: "tenant",
      hostname: "glow.localhost",
      site: { ...site, primaryHostname: "book.glow.test" },
    });
    const response = await proxy(
      new NextRequest("http://glow.localhost:3000/", { headers: { host: "glow.localhost:3000" } }),
    );
    expect(response.headers.get("location")).toBe("http://book.glow.test:3000/");
  });
});
