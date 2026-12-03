/**
 * Task 6.9: PDF invoices through the real API, PostgREST and storage.
 *
 *   Ira owns "Teak" (one branch, no GSTIN, so a bill of supply); Jo owns
 *   another business. Layout and the tax-invoice shapes are covered by the
 *   unit tests (services/invoice-pdf.test.ts).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getPdf } from "@/app/api/v1/invoices/[id]/pdf/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";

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

describe.skipIf(!INTEGRATION)("invoice pdf", () => {
  let ira: TestUser, jo: TestUser;
  let teak: string, invoiceId: string, invoiceNumber: string;

  beforeAll(async () => {
    [ira, jo] = await Promise.all([createUser("ira"), createUser("jo")]);
    const created = await userClient(ira.token).rpc("provision_tenant", {
      p_slug: slug("teak"),
      p_legal_name: "Teak Studio",
      p_display_name: "Teak",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    teak = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", teak)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;

    const invoice = await call(postInvoice, "/api/v1/invoices", {
      token: ira.token,
      tenantId: teak,
      method: "POST",
      body: {
        branchId: branch.data.id,
        billTo: { name: "Ravi" },
        lines: [{ description: "Beard trim", unitPrice: 250, qty: 2 }],
      },
    });
    if (invoice.status !== 201) throw new Error(JSON.stringify(invoice.json));
    invoiceId = invoice.json.id as string;
    invoiceNumber = invoice.json.invoiceNumber as string;

    await userClient(jo.token).rpc("provision_tenant", {
      p_slug: slug("jo"),
      p_legal_name: "Jo",
      p_display_name: "Jo",
      p_business_type: "clinic",
    });
  });

  const pdfPath = () => `/api/v1/invoices/${invoiceId}/pdf`;

  it("shows the invoice as a PDF named after its number", async () => {
    const res = await call(getPdf, pdfPath(), {
      token: ira.token,
      tenantId: teak,
      params: { id: invoiceId },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe(
      `inline; filename="${invoiceNumber.replace(/\//g, "-")}.pdf"`,
    );
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.text.startsWith("%PDF-")).toBe(true);
  });

  it("downloads it with ?download=1", async () => {
    const res = await call(getPdf, `${pdfPath()}?download=1`, {
      token: ira.token,
      tenantId: teak,
      params: { id: invoiceId },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename=".+\.pdf"$/);
  });

  it("is a 404 for an invoice that doesn't exist", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    const res = await call(getPdf, `/api/v1/invoices/${missing}/pdf`, {
      token: ira.token,
      tenantId: teak,
      params: { id: missing },
    });
    expect(res.status).toBe(404);
  });

  it("keeps invoices inside the business", async () => {
    const res = await call(getPdf, pdfPath(), {
      token: jo.token,
      tenantId: teak,
      params: { id: invoiceId },
    });
    expect(res.status).toBe(403);
  });
});
