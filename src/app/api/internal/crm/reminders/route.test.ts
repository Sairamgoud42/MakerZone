import { beforeEach, describe, expect, it, vi } from "vitest";

import { runCustomerReminders } from "@/modules/crm/server";

import { GET } from "./route";

const SECRET = "cron-secret-0123456789";
const env = vi.hoisted(() => ({
  CRON_SECRET: "cron-secret-0123456789" as string | undefined,
  NODE_ENV: "production",
  LOG_LEVEL: "error",
}));

vi.mock("@/lib/env/server", () => ({ serverEnv: env }));
vi.mock("@/modules/crm/server", () => ({ runCustomerReminders: vi.fn() }));

const call = (token?: string) =>
  GET(
    new Request("http://localhost/api/internal/crm/reminders", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    undefined,
  );

const RUN = { businesses: 1, birthdays: 2, anniversaries: 0, revisits: 3 };

beforeEach(() => {
  env.CRON_SECRET = SECRET;
  vi.mocked(runCustomerReminders).mockReset().mockResolvedValue(RUN);
});

describe("GET /api/internal/crm/reminders", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await call()).status).toBe(404);
    expect((await call("guess-guess-guess-guess")).status).toBe(404);
    expect(runCustomerReminders).not.toHaveBeenCalled();
  });

  it("runs the reminder job", async () => {
    const res = await call(SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(RUN);
    expect(runCustomerReminders).toHaveBeenCalledOnce();
  });
});
