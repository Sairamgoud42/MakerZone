import { describe, expect, it } from "vitest";

import { cancelInvoiceSchema, createInvoiceSchema, listInvoicesQuerySchema } from "./invoices";

const BRANCH = "0f8fad5b-d9cb-469f-a165-70867728950e";
const SERVICE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("createInvoiceSchema", () => {
  it("accepts a service line with defaults left to the catalogue", () => {
    expect(
      createInvoiceSchema.parse({
        branchId: BRANCH,
        customerId: "",
        lines: [{ serviceId: SERVICE, qty: "2", discount: "" }],
      }),
    ).toEqual({ branchId: BRANCH, customerId: null, lines: [{ serviceId: SERVICE, qty: 2 }] });
  });

  it("needs a description and price for a custom line", () => {
    const result = createInvoiceSchema.safeParse({
      branchId: BRANCH,
      lines: [{ description: "Shampoo" }],
    });
    expect(result.success).toBe(false);
    expect(
      createInvoiceSchema.safeParse({
        branchId: BRANCH,
        lines: [{ description: "Shampoo, 200 ml", unitPrice: "1,299.50" }],
      }).data?.lines[0],
    ).toEqual({ description: "Shampoo, 200 ml", unitPrice: 1299.5 });
  });

  it("upper-cases and checks the buyer's GSTIN", () => {
    const base = { branchId: BRANCH, lines: [{ serviceId: SERVICE }] };
    expect(createInvoiceSchema.parse({ ...base, buyerGstin: " 27aaaaa0000a1z5 " }).buyerGstin).toBe(
      "27AAAAA0000A1Z5",
    );
    expect(createInvoiceSchema.safeParse({ ...base, buyerGstin: "27AAAA" }).success).toBe(false);
  });

  it("needs lines and refuses unknown fields", () => {
    expect(createInvoiceSchema.safeParse({ branchId: BRANCH, lines: [] }).success).toBe(false);
    expect(
      createInvoiceSchema.safeParse({ branchId: BRANCH, lines: [{ serviceId: SERVICE }], total: 1 })
        .success,
    ).toBe(false);
  });
});

describe("cancelInvoiceSchema", () => {
  it("needs a reason", () => {
    expect(cancelInvoiceSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(cancelInvoiceSchema.parse({ reason: " Billed twice " })).toEqual({
      reason: "Billed twice",
    });
  });
});

describe("listInvoicesQuerySchema", () => {
  it("defaults to the first page and checks dates", () => {
    expect(listInvoicesQuerySchema.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(listInvoicesQuerySchema.safeParse({ from: "02/12/2026" }).success).toBe(false);
    expect(listInvoicesQuerySchema.parse({ status: "paid", page: "2" })).toMatchObject({
      status: "paid",
      page: 2,
    });
  });
});
