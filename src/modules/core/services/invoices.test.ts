import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { cancelInvoice, createInvoice, getInvoice } from "./invoices";

function client({
  rpc = { data: null as unknown, error: null as unknown },
  row = null as unknown,
} = {}) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    rpc: rpcFn,
    query,
    client: { rpc: rpcFn, from: vi.fn(() => query) } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("createInvoice", () => {
  it("sends snake_case lines and leaves unset fields out", async () => {
    const c = client({ rpc: { data: "inv-1", error: null } });
    expect(
      await createInvoice(c.client, "t-1", {
        branchId: "b-1",
        customerId: null,
        lines: [
          { serviceId: "s-1", qty: 2 },
          { description: "Shampoo", unitPrice: 300, taxRateId: "r-18" },
        ],
        idempotencyKey: "till-1-42",
      }),
    ).toBe("inv-1");
    expect(c.rpc).toHaveBeenCalledWith("create_invoice", {
      p_tenant_id: "t-1",
      p_data: {
        branch_id: "b-1",
        idempotency_key: "till-1-42",
        lines: [
          { service_id: "s-1", qty: 2 },
          { description: "Shampoo", unit_price: 300, tax_rate_id: "r-18" },
        ],
      },
    });
  });

  it("puts a line problem on the lines", async () => {
    const c = client({
      rpc: {
        data: null,
        error: { code: "22023", message: "line 2: Colour is not offered at this branch" },
      },
    });
    await rejectsWith(
      createInvoice(c.client, "t-1", { branchId: "b-1", lines: [{ serviceId: "s-1" }] }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        e.message === "Line 2: Colour is not offered at this branch." &&
        JSON.stringify(e.details) ===
          JSON.stringify({
            issues: [{ path: "lines", message: "Line 2: Colour is not offered at this branch." }],
          }),
    );
  });

  it("sends a bill discount, line percentages and the approval code", async () => {
    const c = client({ rpc: { data: "inv-2", error: null } });
    await createInvoice(c.client, "t-1", {
      branchId: "b-1",
      lines: [{ serviceId: "s-1", discountPercent: 10 }],
      discount: { percent: 5 },
      discountApprovalCode: "ABCD-EFGH",
    });
    expect(c.rpc).toHaveBeenCalledWith("create_invoice", {
      p_tenant_id: "t-1",
      p_data: {
        branch_id: "b-1",
        discount: { percent: 5 },
        discount_approval_code: "ABCD-EFGH",
        lines: [{ service_id: "s-1", discount_percent: 10 }],
      },
    });
  });

  it.each([
    [
      '{"reason" : "needs_approval", "percent" : 15.00, "limit" : 10.00}',
      "Discounts above 10% need a manager's approval (this bill is 15% off). Enter an approval code.",
    ],
    [
      '{"reason" : "code_limit", "percent" : 15.00, "limit" : 12.00}',
      "That approval code covers discounts up to 12%; this bill is 15% off.",
    ],
    [
      '{"reason" : "invalid_code", "percent" : 15.00, "limit" : 10.00}',
      "That approval code is wrong, used or expired.",
    ],
  ])("explains a discount that needs approval (%s)", async (details, message) => {
    const c = client({
      rpc: { data: null, error: { code: "MZ021", message: "approval", details } },
    });
    await rejectsWith(
      createInvoice(c.client, "t-1", { branchId: "b-1", lines: [{ serviceId: "s-1" }] }),
      (e) =>
        e.code === "FORBIDDEN" &&
        e.message === message &&
        (e.details?.issues as { path: string }[])[0].path === "discountApprovalCode",
    );
  });
});

describe("cancelInvoice", () => {
  it("explains why a paid invoice can't be cancelled", async () => {
    const c = client({ rpc: { data: null, error: { code: "MZ020", message: "payments" } } });
    await rejectsWith(
      cancelInvoice(c.client, "inv-1", "wrong"),
      (e) =>
        e.code === "CONFLICT" &&
        e.message === "Payments were received for this invoice. Refund them before cancelling.",
    );
  });
});

describe("getInvoice", () => {
  it("is NOT_FOUND outside the caller's branches", async () => {
    await rejectsWith(getInvoice(client().client, "t-1", "inv-1"), (e) => e.code === "NOT_FOUND");
  });

  it("maps numbers, snapshots and lines in order", async () => {
    const c = client({
      row: {
        id: "inv-1",
        invoice_number: "INV/26-27/0001",
        invoice_date: "2026-12-03",
        branch_id: "b-1",
        customer_id: null,
        bill_to: { name: "Asha" },
        seller: { legal_name: "Glow Pvt Ltd", gstin: "29ABCDE1234F1Z5" },
        doc_type: "tax_invoice",
        grand_total: "1180.00",
        amount_paid: "0.00",
        status: "unpaid",
        currency: "INR",
        financial_year: "2026-27",
        issued_at: "2026-12-03T05:00:00Z",
        supply: "intra",
        place_of_supply: "29",
        buyer_gstin: null,
        tax_rounding: "line",
        subtotal: "1000.00",
        discount_total: "0.00",
        cgst_total: "90.00",
        sgst_total: "90.00",
        igst_total: "0.00",
        cess_total: "0.00",
        tax_total: "180.00",
        round_off: "0.00",
        notes: null,
        cancelled_at: null,
        cancel_reason: null,
        invoice_items: [
          {
            position: 2,
            item_type: "custom",
            item_id: null,
            description: "B",
            hsn_sac: null,
            staff_id: null,
            qty: "1.000",
            unit_price: "0.00",
            gross: "0.00",
            discount: "0.00",
            taxable_value: "0.00",
            tax_rate: "0.00",
            cess_rate: "0.00",
            price_includes_tax: false,
            cgst: "0.00",
            sgst: "0.00",
            igst: "0.00",
            cess: "0.00",
            line_total: "0.00",
          },
          {
            position: 1,
            item_type: "service",
            item_id: "s-1",
            description: "A",
            hsn_sac: "999721",
            staff_id: null,
            qty: "1.000",
            unit_price: "1000.00",
            gross: "1000.00",
            discount: "0.00",
            taxable_value: "1000.00",
            tax_rate: "18.00",
            cess_rate: "0.00",
            price_includes_tax: false,
            cgst: "90.00",
            sgst: "90.00",
            igst: "0.00",
            cess: "0.00",
            line_total: "1180.00",
          },
        ],
      },
    });
    const invoice = await getInvoice(c.client, "t-1", "inv-1");
    expect(c.query.eq).toHaveBeenCalledWith("tenant_id", "t-1");
    expect(invoice).toMatchObject({
      invoiceNumber: "INV/26-27/0001",
      billToName: "Asha",
      grandTotal: 1180,
      cgstTotal: 90,
      seller: { legalName: "Glow Pvt Ltd", gstin: "29ABCDE1234F1Z5" },
    });
    expect(invoice.lines.map((l) => [l.position, l.description, l.lineTotal])).toEqual([
      [1, "A", 1180],
      [2, "B", 0],
    ]);
  });
});
