import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { calculateTax, updateTaxRate, updateTaxSettings } from "./tax";

function client(rpc: { data: unknown; error: unknown }) {
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return { rpc: rpcFn, client: { rpc: rpcFn } as unknown as SupabaseClient<Database> };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

// What calculate_tax returns: numeric comes back as numbers or strings.
const engineResult = {
  doc_type: "tax_invoice",
  supply: "intra",
  place_of_supply: "29",
  rounding: "line",
  lines: [
    {
      index: 0,
      unit_price: 1000,
      qty: 1,
      gross: "1000.00",
      discount: 0,
      taxable: "1000.00",
      tax_rate_id: "r-18",
      rate: "18.00",
      cess_rate: "0.00",
      price_includes_tax: false,
      cgst: "90.00",
      sgst: "90.00",
      igst: 0,
      cess: 0,
      total: "1180.00",
    },
  ],
  gross_total: "1000.00",
  invoice_discount: 0,
  discount_percent: 0,
  subtotal: "1000.00",
  discount_total: 0,
  cgst_total: "90.00",
  sgst_total: "90.00",
  igst_total: 0,
  cess_total: 0,
  tax_total: "180.00",
  total: "1180.00",
  round_off: 0,
  grand_total: "1180.00",
  breakup: [
    {
      rate: "18.00",
      cess_rate: "0.00",
      taxable: "1000.00",
      cgst: "90.00",
      sgst: "90.00",
      igst: 0,
      cess: 0,
    },
  ],
};

describe("calculateTax", () => {
  it("sends snake_case lines and maps the answer to numbers", async () => {
    const c = client({ data: engineResult, error: null });
    const result = await calculateTax(c.client, "t-1", {
      branchId: "b-1",
      placeOfSupply: null,
      lines: [{ unitPrice: 1000, qty: 1, discount: 0, taxRateId: "r-18", priceIncludesTax: null }],
    });
    expect(c.rpc).toHaveBeenCalledWith("calculate_tax", {
      p_tenant_id: "t-1",
      p_branch_id: "b-1",
      p_place_of_supply: undefined,
      p_lines: [
        { unit_price: 1000, qty: 1, discount: 0, tax_rate_id: "r-18", price_includes_tax: null },
      ],
      p_discount: undefined,
    });
    expect(result).toMatchObject({
      docType: "tax_invoice",
      supply: "intra",
      cgstTotal: 90,
      grandTotal: 1180,
      lines: [{ taxable: 1000, rate: 18, cgst: 90, total: 1180 }],
      breakup: [{ rate: 18, taxable: 1000 }],
    });
  });

  it("explains an engine refusal", async () => {
    const c = client({
      data: null,
      error: { code: "22023", message: "line 1: choose an active tax rate of this business" },
    });
    await rejectsWith(
      calculateTax(c.client, "t-1", { branchId: "b-1", placeOfSupply: null, lines: [] }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        e.message === "Line 1: choose an active tax rate of this business.",
    );
  });

  it("refuses an unexpected shape", async () => {
    const c = client({ data: { lines: 1 }, error: null });
    await rejectsWith(
      calculateTax(c.client, "t-1", { branchId: "b-1", placeOfSupply: null, lines: [] }),
      (e) => e.code === "INTERNAL",
    );
  });
});

describe("writes", () => {
  it("names how many services still use a rate", async () => {
    const c = client({
      data: null,
      error: { code: "MZ018", message: "used", details: '{"services" : 3}' },
    });
    await rejectsWith(
      updateTaxRate(c.client, "r-18", { isActive: false }),
      (e) =>
        e.code === "CONFLICT" &&
        e.message === "3 services use this rate. Give them another rate first.",
    );
  });

  it("names the services and products that still use a rate", async () => {
    const c = client({
      data: null,
      error: { code: "MZ018", message: "used", details: '{"services" : 1, "products" : 2}' },
    });
    await rejectsWith(
      updateTaxRate(c.client, "r-18", { isActive: false }),
      (e) =>
        e.code === "CONFLICT" &&
        e.message === "1 service and 2 products use this rate. Give them another rate first.",
    );
  });

  it("says when a single product uses a rate", async () => {
    const c = client({
      data: null,
      error: { code: "MZ018", message: "used", details: '{"services" : 0, "products" : 1}' },
    });
    await rejectsWith(
      updateTaxRate(c.client, "r-18", { isActive: false }),
      (e) => e.message === "1 product uses this rate. Give it another rate first.",
    );
  });

  it("sends only the changed settings", async () => {
    const c = client({ data: null, error: null });
    await updateTaxSettings(c.client, "t-1", { taxRounding: "invoice" });
    expect(c.rpc).toHaveBeenCalledWith("update_tax_settings", {
      p_tenant_id: "t-1",
      p_changes: { tax_rounding: "invoice" },
    });
  });
});
