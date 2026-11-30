import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { refreshSession } from "./session";

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));

type CookieMethods = {
  getAll: () => { name: string; value: string }[];
  setAll: (
    cookies: { name: string; value: string; options: Record<string, unknown> }[],
    headers?: Record<string, string>,
  ) => void;
};

/** Makes createServerClient call setAll (as a token refresh does) during getClaims(). */
function mockRefresh(refreshed: { name: string; value: string }[] | null) {
  vi.mocked(createServerClient).mockImplementation((_url, _key, options) => {
    const cookies = (options as { cookies: CookieMethods }).cookies;
    return {
      auth: {
        getClaims: vi.fn(async () => {
          if (refreshed) {
            cookies.setAll(
              refreshed.map((c) => ({ ...c, options: { path: "/", httpOnly: false } })),
              { "Cache-Control": "private, no-store" },
            );
          }
          return { data: null, error: null };
        }),
      },
    } as never;
  });
}

const request = () =>
  new NextRequest("http://localhost:3000/dashboard", {
    headers: { cookie: "sb-ref-auth-token=old" },
  });

describe("refreshSession", () => {
  it("passes the request through when nothing was refreshed", async () => {
    mockRefresh(null);
    const req = request();
    const headers = new Headers(req.headers);
    const response = await refreshSession(req, headers);

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.cookies.getAll()).toEqual([]);
  });

  it("writes refreshed cookies to the response and the forwarded request, uncached", async () => {
    mockRefresh([{ name: "sb-ref-auth-token", value: "new" }]);
    const req = request();
    const headers = new Headers(req.headers);
    const response = await refreshSession(req, headers);

    expect(response.cookies.get("sb-ref-auth-token")?.value).toBe("new");
    expect(headers.get("cookie")).toContain("sb-ref-auth-token=new");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("does not fail the request when Supabase is unreachable", async () => {
    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims: vi.fn().mockRejectedValue(new Error("network down")) },
    } as never);
    const req = request();
    await expect(refreshSession(req, new Headers(req.headers))).resolves.toBeDefined();
  });
});
