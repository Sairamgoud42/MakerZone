import { describe, expect, it, vi } from "vitest";

import { GET } from "./route";

vi.mock("@/lib/env/public", () => ({
  publicEnv: { NEXT_PUBLIC_APP_URL: "https://app.makerzone.in" },
}));

describe("GET <business host>/login", () => {
  it("sends the team to the business's sign-in page on the app host", async () => {
    const res = await GET(new Request("https://glow.makerzone.in/sites/glow/login"), {
      params: Promise.resolve({ slug: "glow" }),
    });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://app.makerzone.in/login?business=glow");
  });
});
