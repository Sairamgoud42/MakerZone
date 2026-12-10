import * as Sentry from "@sentry/nextjs";
import { notFound } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { AppError, ERROR_CODES, type ErrorBody } from "@/lib/errors";
import { logger } from "@/lib/logger";

import { REQUEST_ID_HEADER, resolveRequestId } from "./request-id";
import { route } from "./route";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/things", { headers });

let logLines: Array<{ level: string; msg: string; fields: Record<string, unknown> }>;

beforeEach(() => {
  logLines = [];
  for (const level of ["debug", "info", "warn", "error"] as const) {
    vi.spyOn(logger, level).mockImplementation((msg, fields = {}) => {
      logLines.push({ level, msg, fields });
    });
  }
});

describe("route()", () => {
  it("sends returned data as JSON 200 with a request ID header", async () => {
    const res = await route(() => ({ ok: true }))(request(), undefined);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get(REQUEST_ID_HEADER)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("returns 204 when the handler returns nothing", async () => {
    const res = await route(() => undefined)(request(), undefined);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("passes a Response through, keeping its status", async () => {
    const res = await route(() => Response.json({ id: 1 }, { status: 201 }))(request(), undefined);
    expect(res.status).toBe(201);
    expect(res.headers.get(REQUEST_ID_HEADER)).toBeTruthy();
  });

  it("adds the request ID even when the Response headers are immutable", async () => {
    const res = await route(() => Response.redirect("http://localhost/elsewhere", 307))(
      request(),
      undefined,
    );
    expect(res.status).toBe(307);
    expect(res.headers.get(REQUEST_ID_HEADER)).toBeTruthy();
  });

  it("reuses a safe incoming request ID", async () => {
    const res = await route(() => null)(
      request({ [REQUEST_ID_HEADER]: "trace-1234567" }),
      undefined,
    );
    expect(res.headers.get(REQUEST_ID_HEADER)).toBe("trace-1234567");
  });

  it("turns an AppError into the standard error body", async () => {
    const handler = route(() => {
      throw new AppError("QUOTA_EXCEEDED", { details: { metric: "customers", limit: 500 } });
    });
    const res = await handler(request(), undefined);
    const body = (await res.json()) as ErrorBody;

    expect(res.status).toBe(402);
    expect(body).toEqual({
      error: {
        code: "QUOTA_EXCEEDED",
        message: ERROR_CODES.QUOTA_EXCEEDED.message,
        details: { metric: "customers", limit: 500 },
        requestId: res.headers.get(REQUEST_ID_HEADER),
      },
    });
    expect(logLines.at(-1)).toMatchObject({
      level: "info",
      msg: "request rejected",
      fields: { status: 402, error_code: "QUOTA_EXCEEDED" },
    });
  });

  it("turns a thrown Zod error into 422 VALIDATION_FAILED", async () => {
    const res = await route(() => z.object({ name: z.string() }).parse({}))(request(), undefined);
    const body = (await res.json()) as ErrorBody;

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.details).toEqual({ issues: [{ path: "name", message: expect.any(String) }] });
  });

  it("hides the message and details of unexpected errors, but logs them", async () => {
    const crash = new Error("connection string postgres://user:pw@host");
    const res = await route(() => {
      throw crash;
    })(request(), undefined);
    const body = (await res.json()) as ErrorBody;

    expect(res.status).toBe(500);
    expect(body.error).toEqual({
      code: "INTERNAL",
      message: ERROR_CODES.INTERNAL.message,
      requestId: res.headers.get(REQUEST_ID_HEADER),
    });
    expect(JSON.stringify(body)).not.toContain("postgres");
    expect(logLines.at(-1)).toMatchObject({
      level: "error",
      msg: "request failed",
      fields: { status: 500, error_code: "INTERNAL", err: crash },
    });
  });

  it("hides details of an explicit INTERNAL AppError too", async () => {
    const res = await route(() => {
      throw new AppError("INTERNAL", { message: "secret detail", details: { sql: "select" } });
    })(request(), undefined);
    const body = (await res.json()) as ErrorBody;

    expect(body.error.message).toBe(ERROR_CODES.INTERNAL.message);
    expect(body.error).not.toHaveProperty("details");
  });

  it("reports unexpected errors to Sentry with the request ID, but not expected ones", async () => {
    const crash = new Error("boom");
    const res = await route(
      () => {
        throw crash;
      },
      { name: "/api/v1/things" },
    )(request(), undefined);

    expect(Sentry.captureException).toHaveBeenCalledWith(crash, {
      tags: {
        request_id: res.headers.get(REQUEST_ID_HEADER),
        route: "/api/v1/things",
        error_code: "INTERNAL",
      },
    });

    vi.mocked(Sentry.captureException).mockClear();
    await route(() => {
      throw new AppError("FORBIDDEN");
    })(request(), undefined);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("logs successful quiet routes at debug", async () => {
    await route(() => ({}), { quiet: true })(request(), undefined);
    expect(logLines).toEqual([
      expect.objectContaining({ level: "debug", msg: "request completed" }),
    ]);
  });

  it("lets Next.js control flow such as notFound() through", async () => {
    const handler = route(() => notFound());
    await expect(handler(request(), undefined)).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
  });

  it("logs one completed line with status, duration and the route name", async () => {
    await route(() => ({}), { name: "/api/v1/things/[id]" })(request(), undefined);

    expect(logLines).toHaveLength(1);
    expect(logLines[0]).toMatchObject({
      level: "info",
      msg: "request completed",
      fields: { status: 200, duration_ms: expect.any(Number) },
    });
  });

  it("passes the route context (params) to the handler", async () => {
    const handler = route(async (_req, ctx: { params: Promise<{ id: string }> }) => {
      const { id } = await ctx.params;
      return { id };
    });
    const res = await handler(request(), { params: Promise.resolve({ id: "42" }) });
    expect(await res.json()).toEqual({ id: "42" });
  });

  it("refuses a state-changing request from another site before the handler runs (CSRF)", async () => {
    const handler = vi.fn(() => ({ ok: true }));
    const crossSite = new Request("http://localhost/api/v1/things", {
      method: "POST",
      headers: {
        host: "localhost",
        "sec-fetch-site": "same-site",
        origin: "http://glow.localhost",
      },
    });
    const res = await route(handler)(crossSite, undefined);

    expect(res.status).toBe(403);
    expect(((await res.json()) as ErrorBody).error.code).toBe("FORBIDDEN");
    expect(handler).not.toHaveBeenCalled();

    const sameOrigin = new Request("http://localhost/api/v1/things", {
      method: "POST",
      headers: { host: "localhost", "sec-fetch-site": "same-origin", origin: "http://localhost" },
    });
    expect((await route(handler)(sameOrigin, undefined)).status).toBe(200);
  });
});

describe("resolveRequestId", () => {
  it("accepts plain IDs of 8–128 characters", () => {
    expect(resolveRequestId("abc-123_4.5:6")).toBe("abc-123_4.5:6");
  });

  it.each([
    null,
    undefined,
    "",
    "short",
    "has space 123",
    "<script>alert(1)</script>",
    "a".repeat(129),
  ])("replaces %j with a new UUID", (incoming) => {
    expect(resolveRequestId(incoming)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });
});
