import { describe, expect, it } from "vitest";

import { activeHref } from "./nav";

const HREFS = ["/dashboard", "/invoices/new", "/invoices", "/customers", "/settings/business"];

describe("activeHref", () => {
  it.each([
    ["/invoices", "/invoices"],
    ["/invoices/new", "/invoices/new"],
    ["/invoices/42", "/invoices"],
    ["/customers/groups/7", "/customers"],
    ["/customers-old", null],
    ["/settings/security", null],
  ])("%s → %s", (path, expected) => {
    expect(activeHref(path, HREFS)).toBe(expected);
  });

  it("gives the admin host the same answer with and without the proxy's prefix", () => {
    const admin = ["/", "/tenants", "/plans"];
    for (const base of ["", "/super-admin"]) {
      expect(activeHref(`${base}/tenants/42`, admin, "/super-admin")).toBe("/tenants");
      expect(activeHref(base || "/", admin, "/super-admin")).toBe("/");
      expect(activeHref(`${base}/mfa`, admin, "/super-admin")).toBeNull();
    }
  });
});
