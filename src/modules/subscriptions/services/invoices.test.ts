/**
 * Issuing goes through the database (mocked here; pgTAP 070 covers the SQL).
 * Reading a document uses the caller's client (mocked per table), and the
 * PDFs are real renders (fonts from src/services/pdf/fonts): text inside a PDF
 * is compressed, so these check that each shape renders, one page, in Noto Sans.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const warn = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/logger", () => ({
  logger: { warn, debug: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import {
  getSubscriptionInvoice,
  issueInvoicesQuietly,
  issueSubscriptionInvoices,
  renderSubscriptionInvoicePdf,
} from "./invoices";

const INVOICE = {
  id: "i-1",
  kind: "invoice",
  number: "MZ/26-27/00001",
  issue_date: "2026-12-16",
  payment_id: "p-1",
  refund_id: null,
  invoice_id: null,
  period_start: "2026-12-16T04:30:00+00:00",
  period_end: "2027-01-16T04:30:00+00:00",
  seller: {
    legal_name: "MakerZone Technologies Private Limited",
    gstin: "29AAACM1234A1Z5",
    state_code: "29",
    address: "12 Residency Road, Bengaluru, Karnataka 560025",
    email: "billing@example.com",
  },
  buyer: {
    name: "Inter Traders Pvt Ltd",
    address: { line1: "1 Linking Road", city: "Mumbai", state: "Maharashtra", pincode: "400050" },
  },
  buyer_gstin: "27ABCDE1234F1Z5",
  place_of_supply: "27",
  supply: "inter",
  sac_code: "998315",
  lines: [
    { description: "Growth plan, monthly subscription", amount: 999 },
    { description: "Inventory module (add-on)", amount: "199.00" },
  ],
  currency: "INR",
  subtotal: "1198.00",
  tax_rate: "18.00",
  cgst: "0.00",
  sgst: "0.00",
  igst: "215.64",
  tax_total: "215.64",
  total: "1413.64",
};
const CREDIT_NOTE = {
  ...INVOICE,
  id: "c-1",
  kind: "credit_note",
  number: "MZCN/26-27/0001",
  issue_date: "2026-12-20",
  refund_id: "r-1",
  invoice_id: "i-1",
  supply: "intra",
  place_of_supply: "29",
  buyer_gstin: null,
  lines: [{ description: "Refund for the unused days of the plan", amount: 100 }],
  subtotal: "100.00",
  cgst: "9.00",
  sgst: "9.00",
  igst: "0.00",
  tax_total: "18.00",
  total: "118.00",
};
const PAYMENT = {
  paid_at: "2026-12-16T04:30:00+00:00",
  method: "upi",
  provider_payment_id: "pay_1",
};

/**
 * The caller's client: each table answers its rows in order (one per
 * maybeSingle); filters are recorded by table.
 */
function client(rows: Record<string, unknown[]>, error: unknown = null) {
  const calls: Record<string, unknown[][]> = {};
  const from = (table: string) => {
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => {
        (calls[table] ??= []).push(args);
        return query;
      },
      maybeSingle: async () => ({ data: error ? null : (rows[table]?.shift() ?? null), error }),
    };
    return query;
  };
  return { client: { from } as never, calls };
}

const text = (pdf: Buffer) => pdf.toString("latin1");
const pageCount = (pdf: Buffer) =>
  Number(/\/Type \/Pages[^>]*?\/Count (\d+)/.exec(text(pdf))?.[1] ?? 0);

beforeEach(() => {
  rpc.mockReset();
  warn.mockReset();
});

describe("issueSubscriptionInvoices", () => {
  it("asks the database to issue what is owed and says what it did", async () => {
    rpc.mockResolvedValue({
      data: { invoices: 2, credit_notes: 1, waiting: 0, seller_missing: false },
      error: null,
    });
    await expect(issueSubscriptionInvoices()).resolves.toEqual({
      invoices: 2,
      creditNotes: 1,
      waiting: 0,
      sellerMissing: false,
    });
    expect(rpc).toHaveBeenCalledWith("issue_subscription_invoices");
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns while payments wait for the platform's billing details", async () => {
    rpc.mockResolvedValue({
      data: { invoices: 0, credit_notes: 0, waiting: 3, seller_missing: true },
      error: null,
    });
    await expect(issueSubscriptionInvoices()).resolves.toMatchObject({ sellerMissing: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("billing details"), { waiting: 3 });
  });

  it("stays quiet when nothing waits", async () => {
    rpc.mockResolvedValue({
      data: { invoices: 0, credit_notes: 0, waiting: 0, seller_missing: true },
      error: null,
    });
    await issueSubscriptionInvoices();
    expect(warn).not.toHaveBeenCalled();
  });

  it("fails when the database does", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "40001", message: "serialization" } });
    await expect(issueSubscriptionInvoices()).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("issueInvoicesQuietly", () => {
  it("logs a failure instead of throwing (the hourly job issues them)", async () => {
    rpc.mockRejectedValue(new Error("connection reset"));
    await expect(issueInvoicesQuietly({ tenant_id: "t-1" })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("subscription invoices not issued yet", {
      tenant_id: "t-1",
      error: "connection reset",
    });
  });
});

describe("getSubscriptionInvoice", () => {
  it("reads an invoice of the business with the payment it is for", async () => {
    const { client: c, calls } = client({
      subscription_invoices: [INVOICE],
      subscription_payments: [PAYMENT],
    });
    const doc = await getSubscriptionInvoice(c, "t-1", "i-1");
    expect(doc).toMatchObject({
      kind: "invoice",
      number: "MZ/26-27/00001",
      seller: { legalName: "MakerZone Technologies Private Limited", phone: null },
      buyer: { name: "Inter Traders Pvt Ltd", email: null },
      supply: "inter",
      subtotal: 1198,
      igst: 215.64,
      total: 1413.64,
      payment: { paidAt: PAYMENT.paid_at, method: "upi", reference: "pay_1" },
      against: null,
      refundedAt: null,
    });
    expect(doc.lines).toEqual([
      { description: "Growth plan, monthly subscription", amount: 999 },
      { description: "Inventory module (add-on)", amount: 199 },
    ]);
    // Always within the business, on top of RLS.
    expect(calls.subscription_invoices).toEqual([
      ["tenant_id", "t-1"],
      ["id", "i-1"],
    ]);
    expect(calls.subscription_payments).toEqual([
      ["tenant_id", "t-1"],
      ["id", "p-1"],
    ]);
  });

  it("reads a credit note with the invoice it reduces and when the refund went", async () => {
    const { client: c } = client({
      subscription_invoices: [CREDIT_NOTE, { number: "MZ/26-27/00001", issue_date: "2026-12-16" }],
      subscription_refunds: [{ processed_at: "2026-12-20T05:00:00+00:00" }],
    });
    await expect(getSubscriptionInvoice(c, "t-1", "c-1")).resolves.toMatchObject({
      kind: "credit_note",
      payment: null,
      against: { number: "MZ/26-27/00001", issueDate: "2026-12-16" },
      refundedAt: "2026-12-20T05:00:00+00:00",
    });
  });

  it("is NOT_FOUND for a document the caller can't see", async () => {
    const { client: c } = client({});
    await expect(getSubscriptionInvoice(c, "t-1", "i-9")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("refuses a snapshot it doesn't understand", async () => {
    const { client: c } = client({ subscription_invoices: [{ ...INVOICE, seller: {} }] });
    await expect(getSubscriptionInvoice(c, "t-1", "i-1")).rejects.toMatchObject({
      code: "INTERNAL",
    });
  });
});

describe("renderSubscriptionInvoicePdf", () => {
  it("renders a one-page tax invoice in Noto Sans, named after its number", async () => {
    const { client: c } = client({
      subscription_invoices: [INVOICE],
      subscription_payments: [PAYMENT],
    });
    const { fileName, pdf } = await renderSubscriptionInvoicePdf(c, "t-1", "i-1");
    expect(fileName).toBe("MZ-26-27-00001.pdf");
    expect(text(pdf).startsWith("%PDF-")).toBe(true);
    expect(pageCount(pdf)).toBe(1);
    expect(text(pdf)).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans-Regular/);
    expect(text(pdf)).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans-Bold/);
    expect(text(pdf)).not.toMatch(/\/BaseFont \/Helvetica/);
  });

  it("renders a credit note", async () => {
    const { client: c } = client({
      subscription_invoices: [CREDIT_NOTE, { number: "MZ/26-27/00001", issue_date: "2026-12-16" }],
      subscription_refunds: [{ processed_at: null }],
    });
    const { fileName, pdf } = await renderSubscriptionInvoicePdf(c, "t-1", "c-1");
    expect(fileName).toBe("MZCN-26-27-0001.pdf");
    expect(pageCount(pdf)).toBe(1);
  });

  it("renders a business without an address, GSTIN or a known payment", async () => {
    const { client: c } = client({
      subscription_invoices: [
        {
          ...INVOICE,
          buyer: { name: "Plain Salon" },
          buyer_gstin: null,
          period_start: null,
          period_end: null,
        },
      ],
    });
    const { pdf } = await renderSubscriptionInvoicePdf(c, "t-1", "i-1");
    expect(pageCount(pdf)).toBe(1);
  });
});
