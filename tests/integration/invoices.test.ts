/**
 * Task 6.6: invoices through the real API and PostgREST.
 *
 *   Yara owns "Opal" (Main: GSTIN in Karnataka); Zeb owns another business.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as cancel } from "@/app/api/v1/invoices/[id]/cancel/route";
import { GET as getInvoice } from "@/app/api/v1/invoices/[id]/route";
import { GET as listInvoices, POST as postInvoice } from "@/app/api/v1/invoices/route";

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

describe.skipIf(!INTEGRATION)("invoices", () => {
  let yara: TestUser, zeb: TestUser;
  let opal: string, main: string, haircut: string, invoiceId: string;

  beforeAll(async () => {
    [yara, zeb] = await Promise.all([createUser("yara"), createUser("zeb")]);
    const owner = userClient(yara.token);
    const created = await owner.rpc("provision_tenant", {
      p_slug: slug("opal"),
      p_legal_name: "Opal Salon",
      p_display_name: "Opal",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    opal = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", opal)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const registered = await owner.rpc("update_branch", {
      p_branch_id: main,
      p_changes: { gstin: "29ABCDE1234F1Z5", state_code: "29" },
    });
    if (registered.error) throw registered.error;
    const rate = await owner.rpc("create_tax_rate", {
      p_tenant_id: opal,
      p_data: { name: "GST 18%", rate: 18 },
    });
    if (rate.error) throw rate.error;
    const service = await owner.rpc("create_service", {
      p_tenant_id: opal,
      p_data: { name: "Haircut", duration_min: 30, price: 1000, tax_rate_id: rate.data },
    });
    if (service.error) throw service.error;
    haircut = service.data;
    await userClient(zeb.token).rpc("provision_tenant", {
      p_slug: slug("zeb"),
      p_legal_name: "Zeb",
      p_display_name: "Zeb",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: opal });

  it("raises an invoice with GST and a number", async () => {
    const res = await call(postInvoice, "/api/v1/invoices", {
      ...as(yara),
      method: "POST",
      body: {
        branchId: main,
        billTo: { name: "Walk-in Meera" },
        lines: [
          { serviceId: haircut, qty: "2" },
          { description: "Shampoo, 200 ml", unitPrice: "300" },
        ],
      },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      docType: "tax_invoice",
      supply: "intra",
      status: "unpaid",
      subtotal: 2300,
      cgstTotal: 180,
      sgstTotal: 180,
      grandTotal: 2660,
      billTo: { name: "Walk-in Meera" },
    });
    expect(res.json.invoiceNumber).toMatch(/^INV\/\d{2}-\d{2}\/0001$/);
    expect(res.json.lines).toMatchObject([
      { description: "Haircut", qty: 2, lineTotal: 2360 },
      { description: "Shampoo, 200 ml", itemType: "custom", taxRate: 0, lineTotal: 300 },
    ]);
    invoiceId = res.json.id as string;
  });

  it("makes retries safe with an idempotency key", async () => {
    const body = {
      branchId: main,
      idempotencyKey: randomUUID(),
      lines: [{ serviceId: haircut }],
    };
    const first = await call(postInvoice, "/api/v1/invoices", {
      ...as(yara),
      method: "POST",
      body,
    });
    const second = await call(postInvoice, "/api/v1/invoices", {
      ...as(yara),
      method: "POST",
      body,
    });
    expect(second.json.id).toBe(first.json.id);
  });

  it("lists invoices newest first", async () => {
    const res = await call(listInvoices, "/api/v1/invoices?status=unpaid", as(yara));
    expect(res.status).toBe(200);
    expect(res.json.total).toBe(2);
    expect((res.json.items as { id: string }[]).at(-1)?.id).toBe(invoiceId);
  });

  it("cancels an invoice with a reason", async () => {
    const refused = await call(cancel, `/api/v1/invoices/${invoiceId}/cancel`, {
      ...as(yara),
      method: "POST",
      params: { id: invoiceId },
      body: { reason: "" },
    });
    expect(refused.status).toBe(422);
    const res = await call(cancel, `/api/v1/invoices/${invoiceId}/cancel`, {
      ...as(yara),
      method: "POST",
      params: { id: invoiceId },
      body: { reason: "Billed twice" },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: "cancelled", cancelReason: "Billed twice" });
  });

  it("keeps invoices inside the business", async () => {
    const res = await call(getInvoice, `/api/v1/invoices/${invoiceId}`, {
      ...as(zeb),
      params: { id: invoiceId },
    });
    expect(res.status).toBe(403);
  });
});
