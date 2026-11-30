import { describe, expect, it } from "vitest";

import { runWithRequestContext } from "@/lib/logger";

import { requestMetaFromHeaders } from "./request-meta";

describe("requestMetaFromHeaders", () => {
  it("takes the client IP from the first x-forwarded-for entry", () => {
    const meta = requestMetaFromHeaders(
      new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1", "user-agent": "UA" }),
    );
    expect(meta).toEqual({ ip: "203.0.113.7", userAgent: "UA", requestId: undefined });
  });

  it("falls back to x-real-ip and accepts IPv6", () => {
    expect(requestMetaFromHeaders(new Headers({ "x-real-ip": "2001:db8::1" })).ip).toBe(
      "2001:db8::1",
    );
  });

  it("drops values that are not IP addresses", () => {
    expect(
      requestMetaFromHeaders(new Headers({ "x-forwarded-for": "evil; drop table" })).ip,
    ).toBeUndefined();
  });

  it("uses the request id of the current request context, else the header", () => {
    const headers = new Headers({ "x-request-id": "from-header-123" });
    expect(requestMetaFromHeaders(headers).requestId).toBe("from-header-123");
    runWithRequestContext({ requestId: "from-context-123" }, () => {
      expect(requestMetaFromHeaders(headers).requestId).toBe("from-context-123");
    });
  });
});
