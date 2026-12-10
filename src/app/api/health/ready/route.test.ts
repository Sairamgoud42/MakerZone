import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkReadiness, type Readiness } from "@/modules/saas/server";

import { GET } from "./route";

vi.mock("@/modules/saas/server", () => ({ checkReadiness: vi.fn() }));

const get = () => GET(new Request("http://localhost/api/health/ready"), undefined);

beforeEach(() => vi.mocked(checkReadiness).mockReset());

describe("GET /api/health/ready", () => {
  it("answers 200, uncached, when every check is ok", async () => {
    const ready: Readiness = { status: "ok", checks: { database: "ok", notifications: "ok" } };
    vi.mocked(checkReadiness).mockResolvedValue(ready);

    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(ready);
  });

  it("answers 503 with the failing check otherwise", async () => {
    const late: Readiness = {
      status: "fail",
      checks: { database: "ok", notifications: "delayed" },
    };
    vi.mocked(checkReadiness).mockResolvedValue(late);

    const res = await get();
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(late);
  });
});
