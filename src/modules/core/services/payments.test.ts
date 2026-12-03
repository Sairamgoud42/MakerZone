import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { getPaymentSummary, recordPayments, reversePayment } from "./payments";

function client(rpc: { data: unknown; error: unknown }) {
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return { rpc: rpcFn, client: { rpc: rpcFn } as unknown as SupabaseClient<Database> };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("recordPayments", () => {
  it("sends the split and maps the new balance", async () => {
    const c = client({
      data: {
        batch_id: "b-1",
        payment_ids: ["p-1", "p-2"],
        amount_paid: "1180.00",
        balance: "0.00",
        status: "paid",
      },
      error: null,
    });
    const recorded = await recordPayments(c.client, "inv-1", {
      payments: [
        { method: "cash", amount: 800 },
        { method: "upi", amount: 380, reference: "UPI123" },
      ],
      idempotencyKey: "till-7",
    });
    expect(c.rpc).toHaveBeenCalledWith("record_payments", {
      p_invoice_id: "inv-1",
      p_payments: [
        { method: "cash", amount: 800 },
        { method: "upi", amount: 380, reference: "UPI123" },
      ],
      p_idempotency_key: "till-7",
    });
    expect(recorded).toEqual({
      batchId: "b-1",
      paymentIds: ["p-1", "p-2"],
      amountPaid: 1180,
      balance: 0,
      status: "paid",
    });
  });

  it("puts an overpayment on the payments", async () => {
    const c = client({
      data: null,
      error: { code: "22023", message: "that is more than the balance of 680.00" },
    });
    await rejectsWith(
      recordPayments(c.client, "inv-1", { payments: [{ method: "cash", amount: 1000 }] }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        e.message === "That is more than the balance of 680.00." &&
        JSON.stringify(e.details) ===
          JSON.stringify({
            issues: [{ path: "payments", message: "That is more than the balance of 680.00." }],
          }),
    );
  });

  it("explains a branch the caller can't take payments for", async () => {
    const c = client({
      data: null,
      error: { code: "42501", message: "this needs access to all branches" },
    });
    await rejectsWith(
      recordPayments(c.client, "inv-1", { payments: [{ method: "cash", amount: 1 }] }),
      (e) => e.code === "FORBIDDEN" && e.message === "You can't take payments for this branch.",
    );
  });
});

describe("reversePayment", () => {
  it("passes the reason", async () => {
    const c = client({ data: null, error: null });
    await reversePayment(c.client, "p-1", "Entered twice");
    expect(c.rpc).toHaveBeenCalledWith("reverse_payment", {
      p_payment_id: "p-1",
      p_reason: "Entered twice",
    });
  });
});

describe("getPaymentSummary", () => {
  it("turns numeric totals into numbers", async () => {
    const c = client({
      data: {
        methods: [{ method: "cash", count: 3, total: "1000.00" }],
        count: 3,
        total: "1000.00",
      },
      error: null,
    });
    expect(
      await getPaymentSummary(c.client, "t-1", { from: "2026-12-03", to: "2026-12-03" }),
    ).toEqual({ methods: [{ method: "cash", count: 3, total: 1000 }], count: 3, total: 1000 });
  });
});
