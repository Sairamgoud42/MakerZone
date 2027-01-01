/**
 * Task 13.3: opening stock from a file, through the real API and database.
 * (The commit's rules per row and who may are covered by pgTAP 104.)
 *
 *   Mira owns "Marigold" (Professional: Inventory) with Rose oil and Sandal
 *   soap, two warehouses, and Sandal soap already counted at the shop. Tara
 *   owns "Tiny" on Starter, which has no Inventory.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as exportFile } from "@/app/api/v1/exports/[entity]/route";
import { POST as commit } from "@/app/api/v1/imports/[id]/commit/route";
import { POST as postImport } from "@/app/api/v1/imports/route";
import { GET as template } from "@/app/api/v1/imports/templates/[entity]/route";
import { GET as listLedger } from "@/app/api/v1/inventory-transactions/route";
import { POST as postOpeningStock } from "@/app/api/v1/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { GET as listStock } from "@/app/api/v1/stock-balances/route";
import { POST as postWarehouse } from "@/app/api/v1/warehouses/route";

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

type Handler = (request: Request, context: { params: Promise<unknown> }) => Promise<Response>;

describe.skipIf(!INTEGRATION)("opening stock import", () => {
  let mira: TestUser, tara: TestUser;
  let marigold: string, tiny: string;
  let rose: string, sandal: string, shop: string, godown: string;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "retail",
      p_plan_key: plan,
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = () => ({ token: mira.token, tenantId: marigold });

  beforeAll(async () => {
    [mira, tara] = await Promise.all([createUser("mira"), createUser("tara")]);
    [marigold, tiny] = await Promise.all([
      provision(mira, "Marigold", "professional"),
      provision(tara, "Tiny", "starter"),
    ]);
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", marigold)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;

    const product = async (name: string, variant: Record<string, string>) => {
      const res = await call(postProduct, "/api/v1/products", {
        ...as(),
        method: "POST",
        body: { name, variants: [{ sellingPrice: "300", ...variant }] },
      });
      if (res.status !== 201) throw new Error(`${name}: ${res.status} ${res.text}`);
      return (res.json.variants as { id: string }[])[0]!.id;
    };
    [rose, sandal] = await Promise.all([
      product("Rose oil", { sku: "ROSE-50", barcode: "8901000000011", purchasePrice: "120" }),
      product("Sandal soap", { sku: "SAND-1", purchasePrice: "30" }),
    ]);
    const warehouse = async (name: string, code: string) => {
      const res = await call(postWarehouse, "/api/v1/warehouses", {
        ...as(),
        method: "POST",
        body: { branchId: branch.data.id, name, code },
      });
      if (res.status !== 201) throw new Error(`${name}: ${res.status} ${res.text}`);
      return String(res.json.id);
    };
    shop = await warehouse("Shop floor", "WH-1");
    godown = await warehouse("Godown", "GD-1");
    const counted = await call(postOpeningStock, "/api/v1/opening-stock", {
      ...as(),
      method: "POST",
      body: { warehouseId: shop, lines: [{ variantId: sandal, quantity: "2" }] },
    });
    if (counted.status !== 201) throw new Error(counted.text);
  }, 60_000);

  /** Calls a handler with a GET or a multipart POST, as a browser would. */
  async function send(
    handler: unknown,
    path: string,
    {
      user = mira,
      tenantId = marigold,
      form,
      method,
      params = {},
    }: {
      user?: TestUser;
      tenantId?: string;
      form?: FormData;
      method?: string;
      params?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    const request = new Request(`http://localhost:3000${path}`, {
      method: method ?? (form ? "POST" : "GET"),
      headers: { authorization: `Bearer ${user.token}`, "x-tenant-id": tenantId },
      body: form,
    });
    return (handler as Handler)(request, { params: Promise.resolve(params) });
  }

  const upload = (content: string, user = mira, tenantId = marigold) => {
    const form = new FormData();
    form.set("entity", "opening_stock");
    form.set("file", new File([content], "stock.csv"));
    return send(postImport, "/api/v1/imports", { form, user, tenantId });
  };

  it("offers a template whose columns it reads", async () => {
    const res = await send(template, "/api/v1/imports/templates/opening_stock?format=csv", {
      params: { entity: "opening_stock" },
    });
    expect(res.status).toBe(200);
    const text = (await res.text()).replace(/^\uFEFF/, "");
    expect(text.split(/\r?\n/)[0]).toBe("Warehouse *,Product,SKU,Barcode,Quantity *,Cost each");
  });

  let job: string;

  it("matches each row to a warehouse and an item, and moves nothing yet", async () => {
    const res = await upload(
      [
        "Location,Product,Item code,Barcode,Qty,Cost price",
        "wh-1,Rose oil,rose-50,,10,125.50",
        "Godown,Rose oil,,8901000000011,4,",
        "WH-1,Sandal soap,SAND-1,,5,30",
        "GD-1,Nothing,NOPE,,1,",
        "WH-1,Rose oil,ROSE-50,,3,",
        "GD-1,Sandal soap,SAND-1,,0,",
      ].join("\n"),
    );
    expect(res.status).toBe(201);
    const checked = await res.json();
    job = checked.id;
    expect(checked).toMatchObject({
      entity: "opening_stock",
      status: "validated",
      rowsTotal: 6,
      rowsReady: 2,
      problemCount: 4,
      preview: {
        columns: ["Row", "Warehouse", "Item", "Quantity", "Cost each"],
        rows: [
          ["2", "Shop floor", "Rose oil", "10", "125.5"],
          ["3", "Godown", "Rose oil", "4", "Purchase price"],
        ],
      },
    });
    expect(checked.problems).toEqual([
      {
        line: 4,
        column: "SKU",
        message: "This item already has stock movements at this warehouse.",
      },
      {
        line: 5,
        column: "SKU",
        message: 'No item has the SKU "NOPE". Add it under Products first.',
      },
      { line: 6, column: "SKU", message: "This item and warehouse are on row 2 too." },
      { line: 7, column: "Quantity", message: "Enter a quantity above 0." },
    ]);
    const { count } = await adminClient()
      .from("inventory_transactions")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", marigold)
      .eq("variant_id", rose);
    expect(count).toBe(0);
  });

  it("counts the ready rows once, as opening stock of the import", async () => {
    const done = await send(commit, `/api/v1/imports/${job}/commit`, {
      method: "POST",
      params: { id: job },
    });
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({
      status: "partially_completed",
      rowsSucceeded: 2,
      rowsFailed: 4,
    });
    const again = await send(commit, `/api/v1/imports/${job}/commit`, {
      method: "POST",
      params: { id: job },
    });
    expect((await again.json()).rowsSucceeded).toBe(2);

    const stock = await call(listStock, "/api/v1/stock-balances?q=rose", as());
    expect(
      (stock.json.data as { warehouseId: string; qtyOnHand: number; avgCost: number }[])
        .map((r) => [r.warehouseId, r.qtyOnHand, r.avgCost])
        .sort(),
    ).toEqual(
      [
        [shop, 10, 125.5],
        [godown, 4, 120],
      ].sort(),
    );
    const ledger = await call(listLedger, `/api/v1/inventory-transactions?variantId=${rose}`, as());
    expect(ledger.json.data).toHaveLength(2);
    for (const entry of ledger.json.data as Record<string, unknown>[]) {
      expect(entry).toMatchObject({
        txnType: "opening",
        sourceType: "import_job",
        sourceId: job,
        note: "Imported from stock.csv",
      });
    }
    // Sandal soap keeps the count it had.
    const soap = await call(listStock, `/api/v1/stock-balances?warehouseId=${shop}&q=sand`, as());
    expect((soap.json.data as { qtyOnHand: number }[]).map((r) => r.qtyOnHand)).toEqual([2]);
  });

  it("is for plans with Inventory, and opening stock isn't exported", async () => {
    const res = await upload("Warehouse,SKU,Quantity\nWH-1,X,1", tara, tiny);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("MODULE_NOT_ENTITLED");
    const exported = await send(exportFile, "/api/v1/exports/opening_stock?format=csv", {
      params: { entity: "opening_stock" },
    });
    expect(exported.status).toBe(422);
  });
});
