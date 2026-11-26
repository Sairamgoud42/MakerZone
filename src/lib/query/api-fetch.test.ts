import { describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "./api-fetch";
import { shouldRetry } from "./query-client";

function mockFetch(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

describe("apiFetch", () => {
  it("returns parsed JSON and sends JSON bodies", async () => {
    const fetchMock = mockFetch(Response.json({ id: 1 }, { status: 201 }));

    await expect(apiFetch("/api/v1/things", { method: "POST", json: { a: 1 } })).resolves.toEqual({
      id: 1,
    });

    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(init?.body).toBe('{"a":1}');
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("accept")).toBe("application/json");
    expect(init?.credentials).toBe("same-origin");
  });

  it("resolves to undefined for 204", async () => {
    mockFetch(new Response(null, { status: 204 }));
    await expect(apiFetch("/api/v1/things/1", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("throws ApiError with the code, details and request ID from our error body", async () => {
    mockFetch(
      Response.json(
        {
          error: {
            code: "MODULE_NOT_ENTITLED",
            message: "Your plan does not include this module.",
            details: { module: "inventory" },
            requestId: "req-12345678",
          },
        },
        { status: 403 },
      ),
    );

    const error = await apiFetch("/api/v1/stock").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      code: "MODULE_NOT_ENTITLED",
      details: { module: "inventory" },
      requestId: "req-12345678",
    });
  });

  it("falls back to NOT_FOUND / INTERNAL for responses not in our format", async () => {
    mockFetch(new Response("<html>404</html>", { status: 404, statusText: "Not Found" }));
    await expect(apiFetch("/nope")).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    mockFetch(new Response("Bad gateway", { status: 502, statusText: "Bad Gateway" }));
    await expect(apiFetch("/api/v1/x")).rejects.toMatchObject({ code: "INTERNAL", status: 502 });
  });
});

describe("shouldRetry", () => {
  const apiError = (status: number) =>
    new ApiError(status, { code: status === 429 ? "RATE_LIMITED" : "FORBIDDEN", message: "x" });

  it("never retries 4xx answers", () => {
    expect(shouldRetry(0, apiError(403))).toBe(false);
    expect(shouldRetry(0, apiError(429))).toBe(false);
  });

  it("retries 5xx and network errors up to twice", () => {
    expect(shouldRetry(0, apiError(500))).toBe(true);
    expect(shouldRetry(1, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetry(2, new TypeError("Failed to fetch"))).toBe(false);
  });
});
