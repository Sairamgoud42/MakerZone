import { describe, expect, it } from "vitest";

import { GET } from "./route";

describe("GET /api/health", () => {
  it("answers 200 ok, uncached, with a request ID", async () => {
    const res = await GET(new Request("http://localhost/api/health"), undefined);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(body).toEqual({
      status: "ok",
      environment: "local",
      version: "dev",
      time: expect.any(String),
    });
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
  });
});
