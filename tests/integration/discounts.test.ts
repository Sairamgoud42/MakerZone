/**
 * Task 6.8: discounts and approval through the real API and PostgREST.
 *
 *   Chen owns "Pine" (one branch, no GSTIN); Dara owns another business.
 *   As the owner, Chen holds core.discount.approve, so bills above the
 *   threshold are approved by Chen; the staff-and-code path is covered in
 *   pgTAP (044).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as issueCode } from "@/app/api/v1/discount-approvals/route";
import { PATCH as patchSettings } from "@/app/api/v1/discount-settings/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import { POST as calculate } from "@/app/api/v1/tax/calculate/route";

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

describe.skipIf(!INTEGRATION)("discounts", () => {
  let chen: TestUser, dara: TestUser;
  let pine: string, main: string;

  beforeAll(async () => {
    [chen, dara] = await Promise.all([createUser("chen"), createUser("dara")]);
    const created = await userClient(chen.token).rpc("provision_tenant", {
      p_slug: slug("pine"),
      p_legal_name: "Pine",
      p_display_name: "Pine",
      p_business_type: "spa",
    });
    if (created.error) throw created.error;
    pine = created.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", pine)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    await userClient(dara.token).rpc("provision_tenant", {
      p_slug: slug("dara"),
      p_legal_name: "Dara",
      p_display_name: "Dara",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: pine });

  it("previews a bill discount shared over the lines", async () => {
    const res = await call(calculate, "/api/v1/tax/calculate", {
      ...as(chen),
      method: "POST",
      body: {
        branchId: main,
        lines: [{ unitPrice: 1000 }, { unitPrice: 500 }],
        discount: { percent: 10 },
      },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      grossTotal: 1500,
      invoiceDiscount: 150,
      discountTotal: 150,
      discountPercent: 10,
      grandTotal: 1350,
      lines: [{ discount: 100 }, { discount: 50 }],
    });
  });

  it("sets the approval threshold", async () => {
    const res = await call(patchSettings, "/api/v1/discount-settings", {
      ...as(chen),
      method: "PATCH",
      body: { discountApprovalPercent: "10" },
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ discountApprovalPercent: 10 });
  });

  it("records an approved discount above the threshold", async () => {
    const res = await call(postInvoice, "/api/v1/invoices", {
      ...as(chen),
      method: "POST",
      body: {
        branchId: main,
        lines: [{ description: "Massage", unitPrice: 2000 }],
        discount: { amount: 400 },
      },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      discountTotal: 400,
      invoiceDiscount: 400,
      discountPercent: 20,
      discountApproved: true,
      grandTotal: 1600,
    });
  });

  it("issues a one-time approval code", async () => {
    const res = await call(issueCode, "/api/v1/discount-approvals", {
      ...as(chen),
      method: "POST",
      body: { branchId: main, maxPercent: "25" },
    });
    expect(res.status).toBe(201);
    expect(res.json.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(res.json.maxPercent).toBe(25);
  });

  it("keeps codes and settings inside the business", async () => {
    const res = await call(issueCode, "/api/v1/discount-approvals", {
      ...as(dara),
      method: "POST",
      body: { branchId: main },
    });
    expect(res.status).toBe(403);
  });
});
