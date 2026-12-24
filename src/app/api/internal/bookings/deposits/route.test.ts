import { beforeEach, describe, expect, it, vi } from "vitest";

import { runDepositSweep } from "@/modules/appointments/server";

import { GET } from "./route";

const SECRET = "cron-secret-0123456789";
const env = vi.hoisted(() => ({
  CRON_SECRET: "cron-secret-0123456789" as string | undefined,
  NODE_ENV: "production",
  LOG_LEVEL: "error",
}));

vi.mock("@/lib/env/server", () => ({ serverEnv: env }));
vi.mock("@/modules/appointments/server", () => ({ runDepositSweep: vi.fn() }));

const call = (token?: string) =>
  GET(
    new Request("http://localhost/api/internal/bookings/deposits", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    undefined,
  );

const RUN = { checked: 3, paid: 1, expired: 1, refunded: 0, failed: 0 };

beforeEach(() => {
  env.CRON_SECRET = SECRET;
  vi.mocked(runDepositSweep).mockReset().mockResolvedValue(RUN);
});

describe("GET /api/internal/bookings/deposits", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await call()).status).toBe(404);
    expect((await call("guess-guess-guess-guess")).status).toBe(404);
    expect(runDepositSweep).not.toHaveBeenCalled();
  });

  it("runs the deposit job", async () => {
    const res = await call(SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(RUN);
    expect(runDepositSweep).toHaveBeenCalledOnce();
  });
});
