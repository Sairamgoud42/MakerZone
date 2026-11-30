import { describe, expect, it } from "vitest";

import { requireTenantIdHeader } from "./tenant-header";

const request = (value?: string) =>
  new Request("http://localhost/api", { headers: value ? { "x-tenant-id": value } : {} });

describe("requireTenantIdHeader", () => {
  it("returns the business id", () => {
    expect(requireTenantIdHeader(request("6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11"))).toBe(
      "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11",
    );
  });

  it.each([undefined, "", "not-a-uuid"])("rejects %j", (value) => {
    expect(() => requireTenantIdHeader(request(value))).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" }),
    );
  });
});
