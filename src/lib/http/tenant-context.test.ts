import { describe, expect, it } from "vitest";

import { readCookie, readTenantSelection, requireTenantId } from "./tenant-context";

const T = "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11";
const B = "0b5d1c2e-3f4a-4b6c-8d7e-9f0a1b2c3d4e";

const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api", { headers });

describe("readTenantSelection", () => {
  it("uses the headers as an explicit choice", () => {
    expect(readTenantSelection(request({ "x-tenant-id": T, "x-branch-id": B }))).toEqual({
      tenantId: T,
      branchId: B,
      explicit: true,
    });
  });

  it("prefers the headers over the cookies", () => {
    const other = "11111111-1111-4111-8111-111111111111";
    expect(
      readTenantSelection(request({ "x-tenant-id": T, cookie: `mz_tenant=${other}` })),
    ).toMatchObject({ tenantId: T, branchId: null, explicit: true });
  });

  it("falls back to the cookies as a remembered choice", () => {
    expect(
      readTenantSelection(request({ cookie: `sb-x=abc; mz_tenant=${T}; mz_branch=${B}` })),
    ).toEqual({ tenantId: T, branchId: B, explicit: false });
  });

  it("ignores cookies that are not ids, and a branch without a business", () => {
    expect(readTenantSelection(request({ cookie: `mz_tenant=nope; mz_branch=${B}` }))).toEqual({
      tenantId: null,
      branchId: null,
      explicit: false,
    });
  });

  it.each([
    [{ "x-tenant-id": "" }, "X-Tenant-Id"],
    [{ "x-tenant-id": "not-a-uuid" }, "X-Tenant-Id"],
    [{ "x-tenant-id": T, "x-branch-id": "nope" }, "X-Branch-Id"],
    [{ "x-branch-id": B }, "X-Tenant-Id"],
  ])("rejects malformed headers %j", (headers, path) => {
    expect(() => readTenantSelection(request(headers))).toThrow(
      expect.objectContaining({
        code: "VALIDATION_FAILED",
        details: { issues: [expect.objectContaining({ path })] },
      }),
    );
  });
});

describe("requireTenantId", () => {
  it("returns the business id from the header or the cookie", () => {
    expect(requireTenantId(request({ "x-tenant-id": T }))).toBe(T);
    expect(requireTenantId(request({ cookie: `mz_tenant=${T}` }))).toBe(T);
  });

  it("asks for a business when there is none", () => {
    expect(() => requireTenantId(request())).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" }),
    );
  });
});

describe("readCookie", () => {
  it("finds a cookie by exact name", () => {
    expect(readCookie("a=1; mz_tenant_x=2; mz_tenant=3", "mz_tenant")).toBe("3");
    expect(readCookie(null, "mz_tenant")).toBeNull();
  });
});
