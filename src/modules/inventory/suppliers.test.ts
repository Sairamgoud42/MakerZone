import { describe, expect, it } from "vitest";

import {
  createSupplierSchema,
  listSuppliersQuerySchema,
  paymentTermsLabel,
  updateSupplierSchema,
} from "./suppliers";

const issues = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (result.error?.issues ?? []).map((i) => [i.path.join("."), i.message]);

describe("createSupplierSchema", () => {
  it("needs only a name; blanks are not set", () => {
    expect(createSupplierSchema.parse({ name: "  Kerala Oils ", code: "", gstin: " " })).toEqual({
      name: "Kerala Oils",
      code: null,
      gstin: null,
    });
  });

  it("normalises what people type", () => {
    expect(
      createSupplierSchema.parse({
        name: "Mysore Traders",
        code: "tally/001",
        phone: "98765 43210",
        email: " Sales@Mysore.Example ",
        gstin: "29abcde1234f1z5",
        paymentTermsDays: "30",
        address: { line1: "12 MG Road", city: "", pincode: "570001" },
      }),
    ).toEqual({
      name: "Mysore Traders",
      code: "TALLY/001",
      phone: "+919876543210",
      email: "sales@mysore.example",
      gstin: "29ABCDE1234F1Z5",
      // The GSTIN's state.
      stateCode: "29",
      paymentTermsDays: 30,
      address: { line1: "12 MG Road", pincode: "570001" },
    });
  });

  it("names the field of each problem", () => {
    expect(issues(createSupplierSchema.safeParse({ name: "" }))).toEqual([
      ["name", "Enter the supplier's name."],
    ]);
    expect(
      issues(
        createSupplierSchema.safeParse({
          name: "X",
          code: "no spaces",
          phone: "123",
          email: "nobody",
          gstin: "29ABCDE1234F1Z",
          paymentTermsDays: "7.5",
        }),
      ).map(([path]) => path),
    ).toEqual(["code", "phone", "email", "gstin", "paymentTermsDays"]);
    expect(issues(createSupplierSchema.safeParse({ name: "X", paymentTermsDays: 400 }))).toEqual([
      ["paymentTermsDays", "Use 0 to 365 days."],
    ]);
    expect(
      issues(
        createSupplierSchema.safeParse({ name: "X", gstin: "29ABCDE1234F1Z5", stateCode: "27" }),
      ),
    ).toEqual([["stateCode", "The state code must match the GSTIN's first 2 digits."]]);
    expect(issues(createSupplierSchema.safeParse({ name: "X", rating: 5 }))).toHaveLength(1);
  });
});

describe("updateSupplierSchema", () => {
  it("clears optional fields with null or blank, but not the code", () => {
    expect(updateSupplierSchema.parse({ contactPerson: "", paymentTermsDays: null })).toEqual({
      contactPerson: null,
      paymentTermsDays: null,
    });
    expect(issues(updateSupplierSchema.safeParse({ code: "" }))).toEqual([
      ["code", "Give the supplier a code."],
    ]);
    expect(issues(updateSupplierSchema.safeParse({}))).toEqual([["", "Send at least one change."]]);
    expect(updateSupplierSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });
});

describe("listSuppliersQuerySchema", () => {
  it("shows active suppliers, 25 a page, by default", () => {
    expect(listSuppliersQuerySchema.parse({})).toEqual({ status: "active", page: 1, pageSize: 25 });
    expect(listSuppliersQuerySchema.safeParse({ status: "gone" }).success).toBe(false);
  });
});

describe("paymentTermsLabel", () => {
  it.each([
    [null, ""],
    [0, "On receipt"],
    [1, "1 day"],
    [45, "45 days"],
  ])("%s → %s", (days, label) => {
    expect(paymentTermsLabel(days)).toBe(label);
  });
});
