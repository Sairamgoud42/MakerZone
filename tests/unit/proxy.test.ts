import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { proxy } from "@/proxy";

const resolveHost = vi.hoisted(() => vi.fn());
const forwarded = vi.hoisted(() => ({ headers: null as Headers | null }));
vi.mock("@/modules/tenants/server", () => ({ resolveHost }));
vi.mock("@/lib/supabase/session", () => ({
  refreshSession: vi.fn(async (_request: unknown, headers: Headers) => {
    forwarded.headers = headers;
    return NextResponse.next();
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
