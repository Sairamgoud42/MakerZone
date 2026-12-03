/**
 * Task 6.7: payments through the real API and PostgREST.
 *
 *   Amal owns "Jade" (one branch, no GSTIN: 1000 invoices); Bela owns another.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as recordPayments } from "@/app/api/v1/invoices/[id]/payments/route";
import { GET as getInvoice } from "@/app/api/v1/invoices/[id]/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import { POST as reverse } from "@/app/api/v1/payments/[id]/reverse/route";
import { GET as listPayments } from "@/app/api/v1/payments/route";
import { GET as summary } from "@/app/api/v1/payments/summary/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("payments", () => {
  let amal: TestUser, bela: TestUser;
  let jade: string, main: string, invoiceId: string;

  beforeAll(async () => {
    [amal, bela] = await Promise.all([createUser("amal"), createUser("bela")]);
    const created = await userClient(amal.token).rpc("provision_tenant", {
      p_slug: slug("jade"),
      p_legal_name: "Jade",
      p_display_name: "Jade",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    jade = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", jade)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    await userClient(bela.token).rpc("provision_tenant", {
      p_slug: slug("bela"),
      p_legal_name: "Bela",
      p_display_name: "Bela",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: jade });

  it("takes a split payment that settles an invoice", async () => {
    const invoice = await call(postInvoice, "/api/v1/invoices", {
      ...as(amal),
      method: "POST",
      body: { branchId: main, lines: [{ description: "Facial", unitPrice: 1000 }] },
    });
    expect(invoice.status).toBe(201);
    invoiceId = invoice.json.id as string;

    const res = await call(recordPayments, `/api/v1/invoices/${invoiceId}/payments`, {
      ...as(amal),
      method: "POST",
      params: { id: invoiceId },
      body: {
        idempotencyKey: randomUUID(),
        payments: [
          { method: "cash", amount: "600" },
          { method: "upi", amount: "400", reference: "UPI98765" },
        ],
      },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ amountPaid: 1000, balance: 0, status: "paid" });
    expect(res.json.paymentIds).toHaveLength(2);

    const after = await call(getInvoice, `/api/v1/invoices/${invoiceId}`, {
      ...as(amal),
      params: { id: invoiceId },
    });
    expect(after.json).toMatchObject({ status: "paid", amountPaid: 1000 });
  });

  it("refuses more than the balance", async () => {
    const res = await call(recordPayments, `/api/v1/invoices/${invoiceId}/payments`, {
      ...as(amal),
      method: "POST",
      params: { id: invoiceId },
      body: { payments: [{ method: "cash", amount: 1 }] },
    });
    expect(res.status).toBe(422);
  });

  it("reverses a payment and totals the till", async () => {
    const list = await call(
      listPayments,
      `/api/v1/payments?invoiceId=${invoiceId}&method=upi`,
      as(amal),
    );
    const upi = (list.json.items as { id: string; amount: number }[])[0];
    expect(upi.amount).toBe(400);

    const res = await call(reverse, `/api/v1/payments/${upi.id}/reverse`, {
      ...as(amal),
      method: "POST",
      params: { id: upi.id },
      body: { reason: "UPI failed" },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: "reversed", reverseReason: "UPI failed" });

    const day = (list.json.items as { receivedOn: string }[])[0].receivedOn;
    const totals = await call(summary, `/api/v1/payments/summary?from=${day}&to=${day}`, as(amal));
    expect(totals.json).toMatchObject({
      total: 600,
      count: 1,
      methods: [{ method: "cash", total: 600 }],
    });
  });

  it("keeps payments inside the business", async () => {
    const res = await call(listPayments, "/api/v1/payments", as(bela));
    expect(res.status).toBe(403);
  });
});
