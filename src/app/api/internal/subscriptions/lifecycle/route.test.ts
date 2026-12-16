import { beforeEach, describe, expect, it, vi } from "vitest";

import { processPlanChanges, runSubscriptionLifecycle } from "@/modules/subscriptions/server";

import { GET } from "./route";

const SECRET = "cron-secret-0123456789";
const env = vi.hoisted(() => ({
  CRON_SECRET: "cron-secret-0123456789" as string | undefined,
  NODE_ENV: "production",
  LOG_LEVEL: "error",
}));

vi.mock("@/lib/env/server", () => ({ serverEnv: env }));
vi.mock("@/modules/subscriptions/server", () => ({
  runSubscriptionLifecycle: vi.fn(),
  processPlanChanges: vi.fn(),
}));

const call = (token?: string) =>
  GET(
    new Request("http://localhost/api/internal/subscriptions/lifecycle", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    undefined,
  );

const REFUNDS = { processed: 1, retrying: 0, failed: 0 };

beforeEach(() => {
  env.CRON_SECRET = SECRET;
  env.NODE_ENV = "production";
  vi.mocked(runSubscriptionLifecycle).mockReset().mockResolvedValue({ moved: 1, reminded: 2 });
  vi.mocked(processPlanChanges).mockReset().mockResolvedValue({ stopped: 3, refunds: REFUNDS });
});

describe("GET /api/internal/subscriptions/lifecycle", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await call()).status).toBe(404);
    expect((await call("guess-guess-guess-guess")).status).toBe(404);
    expect(runSubscriptionLifecycle).not.toHaveBeenCalled();
    expect(processPlanChanges).not.toHaveBeenCalled();
  });

  it("runs the lifecycle, then the plan changes, and answers what they did", async () => {
    const res = await call(SECRET);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ moved: 1, reminded: 2, stopped: 3, refunds: REFUNDS });
    expect(runSubscriptionLifecycle).toHaveBeenCalledOnce();
    expect(processPlanChanges).toHaveBeenCalledOnce();
  });

  it("without a cron secret, only runs in development", async () => {
    env.CRON_SECRET = undefined;
    expect((await call()).status).toBe(404);

    env.NODE_ENV = "development";
    expect((await call()).status).toBe(200);
  });
});
