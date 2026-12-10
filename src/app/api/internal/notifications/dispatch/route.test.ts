import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchNotifications } from "@/modules/notifications/server";

import { GET } from "./route";

const SECRET = "cron-secret-0123456789";
const env = vi.hoisted(() => ({ NEXT_PUBLIC_VERCEL_ENV: "production" }));

vi.mock("@/lib/env/public", () => ({ publicEnv: env }));
vi.mock("@/lib/env/server", () => ({
  serverEnv: { CRON_SECRET: "cron-secret-0123456789", NODE_ENV: "production", LOG_LEVEL: "error" },
}));
vi.mock("@/modules/notifications/server", () => ({ dispatchNotifications: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  withMonitor: vi.fn((_slug: string, run: () => unknown) => run()),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

const summary = { claimed: 1, sent: 1, retrying: 0, dead: 0 };
const call = (token?: string) =>
  GET(
    new Request("http://localhost/api/internal/notifications/dispatch", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    undefined,
  );

beforeEach(() => {
  env.NEXT_PUBLIC_VERCEL_ENV = "production";
  vi.mocked(Sentry.withMonitor).mockClear();
  vi.mocked(dispatchNotifications).mockReset().mockResolvedValue(summary);
});

describe("GET /api/internal/notifications/dispatch", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await call()).status).toBe(404);
    expect((await call("guess-guess-guess-guess")).status).toBe(404);
    expect(dispatchNotifications).not.toHaveBeenCalled();
  });

  it("dispatches and checks in with Sentry Crons in production", async () => {
    const res = await call(SECRET);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(summary);
    expect(Sentry.withMonitor).toHaveBeenCalledWith(
      "notifications-dispatch",
      expect.any(Function),
      {
        schedule: { type: "interval", value: 5, unit: "minute" },
        checkinMargin: 5,
        maxRuntime: 5,
      },
    );
  });

  it("does not check in outside production (no schedule there)", async () => {
    env.NEXT_PUBLIC_VERCEL_ENV = "preview";
    const res = await call(SECRET);

    expect(res.status).toBe(200);
    expect(Sentry.withMonitor).not.toHaveBeenCalled();
  });
});
