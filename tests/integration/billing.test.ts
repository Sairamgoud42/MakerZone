/**
 * Task 6.10: a counter bill (createBill: create_invoice, then record_payments)
 * against the real database, as the billing screen's Server Action runs it.
 *
 *   Kim owns "Fern" (one branch, no GSTIN: bills of supply) with a ₹1,000
 *   service. The screen itself is covered by billing-screen.test.tsx.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { createBillSchema } from "@/modules/core";
import { createBill } from "@/modules/core/server";

import { INTEGRATION, adminClient, createUser, slug, userClient, type TestUser } from "./support";

describe.skipIf(!INTEGRATION)("billing", () => {
  let kim: TestUser;
  let fern: string, main: string, facial: string;

  beforeAll(async () => {
    kim = await createUser("kim");
    const owner = userClient(kim.token);
    const created = await owner.rpc("provision_tenant", {
      p_slug: slug("fern"),
      p_legal_name: "Fern Spa",
      p_display_name: "Fern",
      p_business_type: "spa",
    });
    if (created.error) throw created.error;
    fern = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", fern)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const service = await owner.rpc("create_service", {
      p_tenant_id: fern,
      p_data: { name: "Facial", duration_min: 45, price: 1000 },
    });
    if (service.error) throw service.error;
    facial = service.data;
  });

  const bill = (payments: unknown[], key = randomUUID()) =>
    createBill(
      userClient(kim.token),
      fern,
      createBillSchema.parse({
        invoice: {
          branchId: main,
          billTo: { name: "Walk-in" },
          lines: [{ serviceId: facial, qty: 2 }],
          idempotencyKey: `pos-${key}`,
        },
        payments,
      }),
    );

  const paymentsOf = async (invoiceId: string) => {
    const { data, error } = await adminClient()
      .from("payments")
      .select("method, amount")
      .eq("invoice_id", invoiceId);
    if (error) throw error;
    // One batch shares a timestamp: compare in a fixed order.
    return data.map((p) => [p.method, Number(p.amount)]).sort();
  };

  it("charges the whole bill: the blank payment covers the engine's total", async () => {
    const saved = await bill([{ method: "cash" }]);
    expect(saved).toMatchObject({
      docType: "bill_of_supply",
      grandTotal: 2000,
      amountPaid: 2000,
      balance: 0,
      status: "paid",
      paymentError: null,
    });
    expect(await paymentsOf(saved.id)).toEqual([["cash", 2000]]);
  });

  it("splits a payment", async () => {
    const saved = await bill([
      { method: "upi", amount: "500", reference: "UPI-1" },
      { method: "cash" },
    ]);
    expect(saved.status).toBe("paid");
    expect(await paymentsOf(saved.id)).toEqual([
      ["cash", 1500],
      ["upi", 500],
    ]);
  });

  it("saves a pay-later bill unpaid", async () => {
    const saved = await bill([]);
    expect(saved).toMatchObject({ status: "unpaid", amountPaid: 0, balance: 2000 });
    expect(await paymentsOf(saved.id)).toEqual([]);
  });

  it("keeps the bill when the payment is more than the total", async () => {
    const saved = await bill([{ method: "card", amount: "2500" }]);
    expect(saved.status).toBe("unpaid");
    expect(saved.paymentError).toMatch(/more than the balance/i);
    expect(await paymentsOf(saved.id)).toEqual([]);
  });

  it("creates and charges once when the same bill is sent twice", async () => {
    const key = randomUUID();
    const first = await bill([{ method: "cash" }], key);
    const again = await bill([{ method: "cash" }], key);
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ status: "paid", amountPaid: 2000, paymentError: null });
    expect(await paymentsOf(first.id)).toEqual([["cash", 2000]]);
  });
});
