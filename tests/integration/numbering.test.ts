/**
 * Task 6.5: document numbering through the real API and PostgREST.
 *
 *   Wanda owns "Iris" (Growth: two branches); Xavi owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PUT as putSeries } from "@/app/api/v1/document-series/[branchId]/[docType]/route";
import { GET as listSeries } from "@/app/api/v1/document-series/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

interface Row {
  branchId: string;
  branchName: string;
  prefix: string;
  financialYear: string;
  nextNumber: string;
}

describe.skipIf(!INTEGRATION)("document numbering", () => {
  let wanda: TestUser, xavi: TestUser;
  let iris: string;
  let north: string;

  beforeAll(async () => {
    [wanda, xavi] = await Promise.all([createUser("wanda"), createUser("xavi")]);
    const created = await userClient(wanda.token).rpc("provision_tenant", {
      p_slug: slug("iris"),
      p_legal_name: "Iris",
      p_display_name: "Iris",
      p_business_type: "salon",
      p_plan_key: "growth",
    });
    if (created.error) throw created.error;
    iris = created.data;
    const second = await userClient(wanda.token).rpc("create_branch", {
      p_tenant_id: iris,
      p_branch: { name: "North", code: "NORTH" },
    });
    if (second.error) throw second.error;
    north = second.data;
    await userClient(xavi.token).rpc("provision_tenant", {
      p_slug: slug("xavi"),
      p_legal_name: "Xavi",
      p_display_name: "Xavi",
      p_business_type: "clinic",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: iris });

  it("gives every branch its own default prefix", async () => {
    const res = await call(listSeries, "/api/v1/document-series", as(wanda));
    expect(res.status).toBe(200);
    const rows = res.json.data as Row[];
    expect(rows.map((r) => r.prefix)).toEqual(["INV/", "INV2/"]);
    const [main] = rows;
    const fy = main.financialYear;
    expect(main.nextNumber).toBe(`INV/${fy.slice(2, 4)}-${fy.slice(-2)}/0001`);
  });

  it("changes a branch's numbering", async () => {
    const res = await call(putSeries, `/api/v1/document-series/${north}/invoice`, {
      ...as(wanda),
      method: "PUT",
      params: { branchId: north, docType: "invoice" },
      body: { prefix: "nth-", includeFy: false, padding: 5, resetYearly: false },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ branchId: north, prefix: "NTH-", nextNumber: "NTH-00001" });
  });

  it("refuses a prefix another branch uses", async () => {
    const res = await call(putSeries, `/api/v1/document-series/${north}/invoice`, {
      ...as(wanda),
      method: "PUT",
      params: { branchId: north, docType: "invoice" },
      body: { prefix: "INV/", includeFy: true, padding: 4, resetYearly: true },
    });
    expect(res.status).toBe(409);
  });

  it("refuses a number longer than GST allows", async () => {
    const res = await call(putSeries, `/api/v1/document-series/${north}/invoice`, {
      ...as(wanda),
      method: "PUT",
      params: { branchId: north, docType: "invoice" },
      body: { prefix: "ABCDEF/", includeFy: true, padding: 4, resetYearly: true },
    });
    expect(res.status).toBe(422);
  });

  it("keeps numbering inside the business", async () => {
    const res = await call(listSeries, "/api/v1/document-series", as(xavi));
    expect(res.status).toBe(403);
  });
});
