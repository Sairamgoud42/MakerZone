import { describe, expect, it } from "vitest";

import { isSettingKey, parseSettingValue } from "./settings";

describe("parseSettingValue", () => {
  it.each([
    ["billing.gst_rate_percent", "18", 18],
    ["billing.upgrade_credit_percent", "50", 50],
    ["tenants.max_owned_per_user", 3, 3],
    ["email.sender_name", " MakerZone ", "MakerZone"],
    ["support.email", "", null],
    ["support.phone", "+91 98765 43210", "+91 98765 43210"],
    ["billing.seller_legal_name", " MakerZone Pvt Ltd ", "MakerZone Pvt Ltd"],
    ["billing.seller_gstin", "29aaacm1234a1z5", "29AAACM1234A1Z5"],
    ["billing.seller_gstin", " ", null],
    [
      "billing.seller_address",
      "12 Residency Road, Bengaluru 560025",
      "12 Residency Road, Bengaluru 560025",
    ],
    ["billing.sac_code", "998315", "998315"],
    ["legal.grievance_officer", " Asha Rao, Grievance Officer ", "Asha Rao, Grievance Officer"],
    ["legal.grievance_email", "privacy@makerzone.in", "privacy@makerzone.in"],
    ["legal.grievance_email", "", null],
  ] as const)("%s accepts %j", (key, value, expected) => {
    expect(parseSettingValue(key, value)).toEqual(expected);
  });

  it.each([
    ["billing.gst_rate_percent", 150],
    ["billing.upgrade_credit_percent", -1],
    ["tenants.max_owned_per_user", 2.5],
    ["email.sender_name", "Evil <x@y.com>"],
    ["support.email", "not-an-email"],
    ["billing.seller_legal_name", "Two\nlines"],
    ["billing.seller_gstin", "29AAACM1234A1Z"],
    ["billing.seller_address", "x".repeat(301)],
    ["billing.sac_code", "12345"],
    ["legal.grievance_officer", "Two\nlines"],
    ["legal.grievance_email", "privacy"],
  ] as const)("%s rejects %j", (key, value) => {
    expect(() => parseSettingValue(key, value)).toThrow();
  });

  it("needs a message for an enabled banner", () => {
    expect(() =>
      parseSettingValue("ops.maintenance_banner", { enabled: true, message: " ", level: "info" }),
    ).toThrow();
    expect(
      parseSettingValue("ops.maintenance_banner", {
        enabled: false,
        message: "",
        level: "warning",
      }),
    ).toEqual({ enabled: false, message: "", level: "warning" });
  });
});

describe("isSettingKey", () => {
  it("knows only the defined settings", () => {
    expect(isSettingKey("support.email")).toBe(true);
    expect(isSettingKey("constructor")).toBe(false);
    expect(isSettingKey("nope.nope")).toBe(false);
  });
});
