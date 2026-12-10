import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

import { checkReadiness } from "./health";

// The query builder: each filter is recorded and returns the builder; the
// last call (abortSignal) resolves with the response set by `respond`.
const calls = vi.hoisted(() => [] as Array<[string, ...unknown[]]>);
const response = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock("@/lib/supabase/admin", () => {
  const builder: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of ["from", "select", "eq", "lt"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.abortSignal = async () => {
    const result = response.current;
    if (result instanceof Error) throw result;
    return result;
  };
  return { getSupabaseAdminClient: () => builder };
});

const now = new Date("2026-12-10T10:00:00Z");

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});

describe("checkReadiness", () => {
  it("is ok when the database answers and nothing is late", async () => {
    response.current = { count: 0, error: null };

    await expect(checkReadiness(now)).resolves.toEqual({
      status: "ok",
      checks: { database: "ok", notifications: "ok" },
    });
    expect(calls).toEqual([
      ["from", "notifications"],
      ["select", "id", { count: "exact", head: true }],
      ["eq", "status", "queued"],
      ["lt", "send_at", "2026-12-10T09:45:00.000Z"],
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("fails when notifications are 15+ minutes late, and logs how many", async () => {
    response.current = { count: 3, error: null };

    await expect(checkReadiness(now)).resolves.toEqual({
      status: "fail",
      checks: { database: "ok", notifications: "delayed" },
    });
    expect(logger.warn).toHaveBeenCalledWith("readiness: notifications delayed", {
      late_notifications: 3,
      late_after_minutes: 15,
    });
  });

  it("fails when the database returns an error", async () => {
    const error = { message: "connection refused", code: "PGRST000" };
    response.current = { count: null, error };

    await expect(checkReadiness(now)).resolves.toEqual({
      status: "fail",
      checks: { database: "fail", notifications: "unknown" },
    });
    expect(logger.warn).toHaveBeenCalledWith("readiness: database check failed", { err: error });
  });

  it("fails when the query throws (e.g. the 5 s timeout)", async () => {
    response.current = new DOMException("The operation timed out.", "TimeoutError");

    await expect(checkReadiness(now)).resolves.toMatchObject({
      status: "fail",
      checks: { database: "fail" },
    });
  });
});
