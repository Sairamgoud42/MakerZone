/**
 * Task 6.4: tax rates, settings and the GST engine through the real API.
 *
 *   Uday owns "Fern Spa" (Main: GSTIN in Karnataka); Vera owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as calculate } from "@/app/api/v1/tax/calculate/route";
import { PATCH as patchSettings } from "@/app/api/v1/tax/settings/route";
import { PATCH as patchRate } from "@/app/api/v1/tax-rates/[id]/route";
import { GET as listRates, POST as postRate } from "@/app/api/v1/tax-rates/route";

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

describe.skipIf(!INTEGRATION)("tax", () => {
  let uday: TestUser, vera: TestUser;
  let fern: string;
  let main: string;
  let gst18: string;

  beforeAll(async () => {
    [uday, vera] = await Promise.all([createUser("uday"), createUser("vera")]);
    const created = await userClient(uday.token).rpc("provision_tenant", {
      p_slug: slug("fern-spa"),
      p_legal_name: "Fern Spa",
      p_display_name: "Fern Spa",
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
    const registered = await userClient(uday.token).rpc("update_branch", {
      p_branch_id: main,
      p_changes: { gstin: "29ABCDE1234F1Z5", state_code: "29" },
    });
    if (registered.error) throw registered.error;
    await userClient(vera.token).rpc("provision_tenant", {
      p_slug: slug("vera"),
      p_legal_name: "Vera",
      p_display_name: "Vera",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: fern });

  it("adds a rate", async () => {
    const res = await call(postRate, "/api/v1/tax-rates", {
      ...as(uday),
      method: "POST",
      body: { name: "GST 18%", rate: "18" },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ name: "GST 18%", rate: 18, cessRate: 0, kind: "taxable" });
    gst18 = res.json.id as string;
  });

  it("refuses to change a rate's percentage", async () => {
    const res = await call(patchRate, `/api/v1/tax-rates/${gst18}`, {
      ...as(uday),
      method: "PATCH",
      params: { id: gst18 },
      body: { rate: 12 },
    });
    expect(res.status).toBe(422);
  });

  it("calculates CGST + SGST within the state and IGST outside it", async () => {
    const lines = [{ unitPrice: 1000, taxRateId: gst18 }];
    const intra = await call(calculate, "/api/v1/tax/calculate", {
      ...as(uday),
      method: "POST",
      body: { branchId: main, lines },
    });
    expect(intra.status).toBe(200);
    expect(intra.json).toMatchObject({
      docType: "tax_invoice",
      supply: "intra",
      cgstTotal: 90,
      sgstTotal: 90,
      grandTotal: 1180,
    });

    const inter = await call(calculate, "/api/v1/tax/calculate", {
      ...as(uday),
      method: "POST",
      body: { branchId: main, placeOfSupply: "27", lines },
    });
    expect(inter.json).toMatchObject({ supply: "inter", igstTotal: 180, cgstTotal: 0 });
  });

  it("follows the business's price and rounding settings", async () => {
    const saved = await call(patchSettings, "/api/v1/tax/settings", {
      ...as(uday),
      method: "PATCH",
      body: { taxMode: "inclusive", roundOffTotal: false },
    });
    expect(saved.json).toEqual({ taxMode: "inclusive", taxRounding: "line", roundOffTotal: false });

    const res = await call(calculate, "/api/v1/tax/calculate", {
      ...as(uday),
      method: "POST",
      body: { branchId: main, lines: [{ unitPrice: 500, taxRateId: gst18 }] },
    });
    expect(res.json).toMatchObject({
      subtotal: 423.72,
      cgstTotal: 38.14,
      sgstTotal: 38.14,
      grandTotal: 500,
      roundOff: 0,
    });
  });

  it("keeps rates and the engine inside the business", async () => {
    const rates = await call(listRates, "/api/v1/tax-rates", as(vera));
    expect(rates.status).toBe(403);
    const res = await call(calculate, "/api/v1/tax/calculate", {
      ...as(vera),
      method: "POST",
      body: { branchId: main, lines: [{ unitPrice: 100 }] },
    });
    expect(res.status).toBe(403);
  });
});
