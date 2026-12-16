import { beforeEach, describe, expect, it, vi } from "vitest";

import { runSubscriptionLifecycle } from "@/modules/subscriptions/server";

import { GET } from "./route";

const SECRET = "cron-secret-0123456789";
const env = vi.hoisted(() => ({
  CRON_SECRET: "cron-secret-0123456789" as string | undefined,
  NODE_ENV: "production",
  LOG_LEVEL: "error",
}));

vi.mock("@/lib/env/server", () => ({ serverEnv: env }));
vi.mock("@/modules/subscriptions/server", () => ({ runSubscriptionLifecycle: vi.fn() }));

const call = (token?: string) =>
  GET(
    new Request("http://localhost/api/internal/subscriptions/lifecycle", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    undefined,
  );

beforeEach(() => {
  env.CRON_SECRET = SECRET;
  env.NODE_ENV = "production";
  vi.mocked(runSubscriptionLifecycle).mockReset().mockResolvedValue({ moved: 1, reminded: 2 });
});

describe("GET /api/internal/subscriptions/lifecycle", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await call()).status).toBe(404);
    expect((await call("guess-guess-guess-guess")).status).toBe(404);
    expect(runSubscriptionLifecycle).not.toHaveBeenCalled();
  });

  it("runs the lifecycle and answers what it did", async () => {
    const res = await call(SECRET);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ moved: 1, reminded: 2 });
    expect(runSubscriptionLifecycle).toHaveBeenCalledOnce();
  });

  it("without a cron secret, only runs in development", async () => {
    env.CRON_SECRET = undefined;
    expect((await call()).status).toBe(404);

    env.NODE_ENV = "development";
    expect((await call()).status).toBe(200);
  });
});
