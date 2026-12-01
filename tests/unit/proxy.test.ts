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

  it.each(["/login", "/api/v1/admin/me", "/auth/confirm", "/forgot-password"])(
    "serves %s as it is",
    async (path) => {
      resolveHost.mockResolvedValue(adminHost);
      const response = await proxy(adminRequest(path));
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    },
  );

  it("keeps /super-admin unreachable from other hosts", async () => {
    resolveHost.mockResolvedValue({ kind: "workspace", hostname: "app.makerzone.in" });
    expect((await proxy(request("/super-admin"))).status).toBe(404);
  });
});
