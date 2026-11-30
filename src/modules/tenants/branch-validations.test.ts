import { describe, expect, it } from "vitest";

import { createBranchSchema, updateBranchSchema, workingHoursSchema } from "./branch-validations";

const paths = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => i.path.join(".")) ?? [];

describe("createBranchSchema", () => {
  it("normalises the code and clears blank optional fields", () => {
    expect(
      createBranchSchema.parse({ name: " North ", code: " blr-1 ", phone: " ", email: "" }),
    ).toEqual({ name: "North", code: "BLR-1", phone: null, email: null });
  });

  it("takes the state code from the GSTIN", () => {
    expect(
      createBranchSchema.parse({ name: "N", code: "N", gstin: "29abcde1234f1z5" }),
    ).toMatchObject({ gstin: "29ABCDE1234F1Z5", stateCode: "29" });
  });

  it("rejects a state code that does not match the GSTIN", () => {
    const result = createBranchSchema.safeParse({
      name: "N",
      code: "N",
      gstin: "29ABCDE1234F1Z5",
      stateCode: "27",
    });
    expect(paths(result)).toEqual(["stateCode"]);
  });

  it.each([
    [{ code: "N" }, "name"],
    [{ name: "N", code: "TOO-LONG-CODE" }, "code"],
    [{ name: "N", code: "N", gstin: "nope" }, "gstin"],
    [{ name: "N", code: "N", phone: "12" }, "phone"],
    [{ name: "N", code: "N", email: "x@" }, "email"],
  ])("rejects %j at %s", (input, path) => {
    expect(paths(createBranchSchema.safeParse(input))).toContain(path);
  });
});

describe("updateBranchSchema", () => {
  it("accepts a partial change and null to clear", () => {
    expect(updateBranchSchema.parse({ phone: null, isActive: false })).toEqual({
      phone: null,
      isActive: false,
    });
  });

  it("only makes a branch the default, never unsets it", () => {
    expect(updateBranchSchema.parse({ isDefault: true })).toEqual({ isDefault: true });
    expect(paths(updateBranchSchema.safeParse({ isDefault: false }))).toEqual(["isDefault"]);
  });

  it("needs at least one change", () => {
    expect(updateBranchSchema.safeParse({}).success).toBe(false);
  });
});

describe("workingHoursSchema", () => {
  it("accepts shifts per weekday", () => {
    const hours = {
      mon: [
        { open: "09:00", close: "13:00" },
        { open: "14:00", close: "18:00" },
      ],
      sun: [],
    };
    expect(workingHoursSchema.parse(hours)).toEqual(hours);
  });

  it.each([
    [{ mon: [{ open: "9:00", close: "18:00" }] }, "mon.0.open"],
    [{ mon: [{ open: "18:00", close: "09:00" }] }, "mon.0.close"],
    [
      {
        tue: [
          { open: "09:00", close: "13:00" },
          { open: "12:00", close: "18:00" },
        ],
      },
      "tue",
    ],
    [{ funday: [] }, ""], // unknown day: reported on the object
  ])("rejects %j at %s", (hours, path) => {
    expect(paths(workingHoursSchema.safeParse(hours))).toContain(path);
  });
});
