import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { logger, runWithRequestContext, updateRequestContext } from ".";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

beforeEach(() => {
  vi.mocked(Sentry.captureException).mockClear();
  vi.mocked(Sentry.captureMessage).mockClear();
});

/** Captures what the logger writes to one console method, as parsed JSON lines. */
function capture(method: "log" | "warn" | "error") {
  const spy = vi.spyOn(console, method).mockImplementation(() => {});
  return () => spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
}

describe("logger", () => {
  it("writes one JSON line with level, time and message (NODE_ENV=test)", () => {
    const lines = capture("log");
    logger.info("hello", { invoice_id: "inv_1" });

    expect(lines()).toEqual([
      { level: "info", time: expect.any(String), msg: "hello", invoice_id: "inv_1" },
    ]);
  });

  it("sends warn and error to their own console streams", () => {
    const warns = capture("warn");
    const errors = capture("error");
    logger.warn("careful");
    logger.error("broken", { err: new Error("boom") });

    expect(warns()[0]).toMatchObject({ level: "warn", msg: "careful" });
    expect(errors()[0]).toMatchObject({
      level: "error",
      msg: "broken",
      err: { message: "boom" },
    });
  });

  it("adds the request context to every line written inside a request", () => {
    const lines = capture("log");
    runWithRequestContext({ requestId: "req-123456", method: "GET", route: "/api/x" }, () => {
      logger.info("first");
      updateRequestContext({ tenantId: "t1", userId: "u1" });
      logger.info("second");
    });
    logger.info("outside");

    const [first, second, outside] = lines();
    expect(first).toMatchObject({ request_id: "req-123456", method: "GET", route: "/api/x" });
    expect(first).not.toHaveProperty("tenant_id");
    expect(second).toMatchObject({ request_id: "req-123456", tenant_id: "t1", user_id: "u1" });
    expect(outside).not.toHaveProperty("request_id");
  });

  it("child loggers add their fields; call fields win", () => {
    const lines = capture("log");
    const billing = logger.child({ module: "billing", step: "a" });
    billing.info("charged", { step: "b" });

    expect(lines()[0]).toMatchObject({ module: "billing", step: "b", msg: "charged" });
  });

  it("skips levels below LOG_LEVEL", async () => {
    vi.stubEnv("LOG_LEVEL", "warn");
    vi.resetModules();
    const fresh = await import(".");
    const logs = capture("log");
    const warns = capture("warn");

    fresh.logger.debug("hidden");
    fresh.logger.info("hidden");
    fresh.logger.warn("shown");

    expect(logs()).toEqual([]);
    expect(warns()).toHaveLength(1);
  });

  it("redacts sensitive fields", () => {
    const lines = capture("log");
    logger.info("login", { email: "a@b.c", password: "hunter2" });

    expect(lines()[0]).toMatchObject({ email: "a@b.c", password: "[REDACTED]" });
  });
});

describe("logger → Sentry", () => {
  it("reports an error line's Error as an exception, tagged with the request and business", () => {
    capture("error");
    const boom = new Error("boom");
    runWithRequestContext({ requestId: "req-123456", method: "GET", route: "/api/x" }, () => {
      updateRequestContext({ tenantId: "t1", userId: "u1" });
      logger.error("request failed", { err: boom, error_code: "INTERNAL", api_key: "k" });
    });

    expect(Sentry.captureException).toHaveBeenCalledWith(boom, {
      tags: {
        log: "request failed",
        request_id: "req-123456",
        method: "GET",
        route: "/api/x",
        tenant_id: "t1",
        error_code: "INTERNAL",
      },
      contexts: { log: { api_key: "[REDACTED]" } },
    });
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it("never sends the user ID", () => {
    capture("error");
    runWithRequestContext({ requestId: "req-123456", method: "GET", route: "/api/x" }, () => {
      updateRequestContext({ userId: "u1" });
      logger.error("broken");
    });

    expect(JSON.stringify(vi.mocked(Sentry.captureMessage).mock.calls)).not.toContain("u1");
  });

  it("reports an error line without an Error as a message, with its fields", () => {
    capture("error");
    logger.error("notification dead", { notification_id: "n1", err: { message: "no" } });

    expect(Sentry.captureMessage).toHaveBeenCalledWith("notification dead", {
      level: "error",
      tags: { log: "notification dead" },
      contexts: { log: { notification_id: "n1", err: { message: "no" } } },
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("does not report warn or info lines", () => {
    capture("warn");
    capture("log");
    logger.warn("will retry", { err: new Error("flaky") });
    logger.info("fine");

    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });
});
