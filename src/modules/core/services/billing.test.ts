import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import type { CreateBillInput } from "../billing";
import { createBill } from "./billing";
import { createInvoice, getInvoice, type Invoice } from "./invoices";
import { recordPayments } from "./payments";

vi.mock("./invoices", () => ({ createInvoice: vi.fn(), getInvoice: vi.fn() }));
vi.mock("./payments", () => ({ recordPayments: vi.fn() }));

const client = {} as SupabaseClient<Database>;

const saved = {
  id: "inv-1",
  invoiceNumber: "INV/26-27/0007",
  docType: "tax_invoice",
  grandTotal: 1180,
  amountPaid: 0,
  status: "unpaid",
  currency: "INR",
} as Invoice;

const input = (payments: CreateBillInput["payments"] = []): CreateBillInput => ({
  invoice: { branchId: "b-1", lines: [{ serviceId: "s-1" }], idempotencyKey: "pos-k-1" },
  payments,
});

beforeEach(() => {
  vi.mocked(createInvoice).mockResolvedValue("inv-1");
  vi.mocked(getInvoice).mockResolvedValue(saved);
  vi.mocked(recordPayments).mockResolvedValue({
    batchId: "b",
    paymentIds: ["p-1"],
    amountPaid: 1180,
    balance: 0,
    status: "paid",
  });
});

describe("createBill", () => {
  it("saves the bill and takes the payment for the saved total", async () => {
    const bill = await createBill(client, "t-1", input([{ method: "cash" }]));
    expect(createInvoice).toHaveBeenCalledWith(client, "t-1", input().invoice);
    expect(recordPayments).toHaveBeenCalledWith(client, "inv-1", {
      payments: [{ method: "cash", amount: 1180 }],
      idempotencyKey: "pos-k-1:pay",
    });
    expect(bill).toEqual({
      id: "inv-1",
      invoiceNumber: "INV/26-27/0007",
      docType: "tax_invoice",
      grandTotal: 1180,
      amountPaid: 1180,
      balance: 0,
      status: "paid",
      currency: "INR",
      paymentError: null,
    });
  });

  it("splits: given amounts as they are, the blank one gets the rest", async () => {
    vi.mocked(recordPayments).mockResolvedValue({
      batchId: "b",
      paymentIds: ["p-1", "p-2"],
      amountPaid: 1180,
      balance: 0,
      status: "paid",
    });
    await createBill(
      client,
      "t-1",
      input([{ method: "upi", amount: 1000, reference: "R1" }, { method: "cash" }]),
    );
    expect(vi.mocked(recordPayments).mock.calls[0][2].payments).toEqual([
      { method: "upi", amount: 1000, reference: "R1" },
      { method: "cash", amount: 180 },
    ]);
  });

  it("saves a pay-later bill without payments", async () => {
    const bill = await createBill(client, "t-1", input());
    expect(recordPayments).not.toHaveBeenCalled();
    expect(bill).toMatchObject({ status: "unpaid", amountPaid: 0, balance: 1180 });
  });

  it("records nothing for a zero bill (the database marks it paid)", async () => {
    vi.mocked(getInvoice).mockResolvedValue({ ...saved, grandTotal: 0, status: "paid" });
    const bill = await createBill(client, "t-1", input([{ method: "cash" }]));
    expect(recordPayments).not.toHaveBeenCalled();
    expect(bill.status).toBe("paid");
  });

  it("keeps the saved bill when the payment is refused, with the reason", async () => {
    vi.mocked(recordPayments).mockRejectedValue(
      new AppError("VALIDATION_FAILED", { message: "That is more than the balance of 1180." }),
    );
    const bill = await createBill(client, "t-1", input([{ method: "cash", amount: 2000 }]));
    expect(bill).toMatchObject({
      id: "inv-1",
      status: "unpaid",
      paymentError: "That is more than the balance of 1180.",
    });
  });

  it("never shows a server fault's message", async () => {
    vi.mocked(recordPayments).mockRejectedValue(new Error("connection reset"));
    const bill = await createBill(client, "t-1", input([{ method: "cash" }]));
    expect(bill.paymentError).toBe("The payment couldn't be recorded.");
  });

  it("passes on what stops the bill itself", async () => {
    vi.mocked(createInvoice).mockRejectedValue(new AppError("FORBIDDEN", { message: "approval" }));
    await expect(createBill(client, "t-1", input([{ method: "cash" }]))).rejects.toThrow(
      "approval",
    );
    expect(recordPayments).not.toHaveBeenCalled();
  });
});
