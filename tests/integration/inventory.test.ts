/**
 * Task 13.2: warehouses and the stock ledger through the real API and
 * PostgREST. (stock_move's rules, the negative-stock setting and who sees what
 * are covered by pgTAP 103.)
 *
 *   Ravi owns "Saffron" (Professional: Inventory) with Rose oil and Sandal
 *   soap. Tara owns "Tiny" on Starter, which has no Inventory.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as listLedger } from "@/app/api/v1/inventory-transactions/route";
import { GET as getSettings, PATCH as patchSettings } from "@/app/api/v1/inventory-settings/route";
import { POST as postOpeningStock } from "@/app/api/v1/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { GET as listStock } from "@/app/api/v1/stock-balances/route";
import {
  DELETE as deleteWarehouse,
  GET as getWarehouse,
  PATCH as patchWarehouse,
} from "@/app/api/v1/warehouses/[id]/route";
import { GET as listWarehouses, POST as postWarehouse } from "@/app/api/v1/warehouses/route";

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

interface Warehouse {
  id: string;
  branchId: string;
  branchName: string | null;
  name: string;
  code: string;
  isDefault: boolean;
}

describe.skipIf(!INTEGRATION)("warehouses and stock", () => {
  let ravi: TestUser, tara: TestUser;
  let saffron: string, tiny: string, main: string;
  let rose: string, sandal: string;
  let store: Warehouse;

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
  const as = () => ({ token: ravi.token, tenantId: saffron });
  const addWarehouse = (body: unknown) =>
    call(postWarehouse, "/api/v1/warehouses", { ...as(), method: "POST", body });
  const count = (body: unknown) =>
    call(postOpeningStock, "/api/v1/opening-stock", { ...as(), method: "POST", body });

  beforeAll(async () => {
    [ravi, tara] = await Promise.all([createUser("ravi"), createUser("tara")]);
    [saffron, tiny] = await Promise.all([
      provision(ravi, "Saffron", "professional"),
      provision(tara, "Tiny", "starter"),
    ]);
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", saffron)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const add = async (name: string, sku: string, purchasePrice: string, minStock: string) => {
      const res = await call(postProduct, "/api/v1/products", {
        ...as(),
        method: "POST",
        body: { name, variants: [{ sku, sellingPrice: "300", purchasePrice, minStock }] },
      });
      if (res.status !== 201) throw new Error(`${name}: ${res.status} ${res.text}`);
      return (res.json.variants as { id: string }[])[0]!.id;
    };
    [rose, sandal] = await Promise.all([
      add("Rose oil", "ROSE-50", "120", "2"),
      add("Sandal soap", "SAND-1", "30", "50"),
    ]);
  }, 60_000);

  it("adds warehouses: the first of a branch is its default, a blank code is WH-n", async () => {
    const first = await addWarehouse({ branchId: main, name: "Shop floor" });
    expect(first.status).toBe(201);
    store = first.json as unknown as Warehouse;
    expect(store).toMatchObject({ code: "WH-1", isDefault: true, branchId: main });
    expect(store.branchName).toEqual(expect.any(String));

    const godown = await addWarehouse({ branchId: main, name: "Godown", code: "gd-1" });
    expect(godown.status).toBe(201);
    expect(godown.json).toMatchObject({ code: "GD-1", isDefault: false });

    const taken = await addWarehouse({ branchId: main, name: "Other", code: "GD-1" });
    expect(taken.status).toBe(409);
    expect(taken.json.error).toMatchObject({
      message: "Another warehouse already uses this code.",
    });

    const list = await call(listWarehouses, "/api/v1/warehouses", as());
    expect((list.json.data as Warehouse[]).map((w) => w.code)).toEqual(["WH-1", "GD-1"]);
  });

  it("changes the default, and refuses to leave a branch without one", async () => {
    const list = await call(listWarehouses, "/api/v1/warehouses", as());
    const godown = (list.json.data as Warehouse[]).find((w) => w.code === "GD-1")!;
    const made = await call(patchWarehouse, `/api/v1/warehouses/${godown.id}`, {
      ...as(),
      method: "PATCH",
      params: { id: godown.id },
      body: { isDefault: true, name: "Main godown" },
    });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ isDefault: true, name: "Main godown" });
    const refused = await call(patchWarehouse, `/api/v1/warehouses/${godown.id}`, {
      ...as(),
      method: "PATCH",
      params: { id: godown.id },
      body: { isDefault: false },
    });
    expect(refused.status).toBe(422);
    const back = await call(patchWarehouse, `/api/v1/warehouses/${store.id}`, {
      ...as(),
      method: "PATCH",
      params: { id: store.id },
      body: { isDefault: true },
    });
    expect(back.json).toMatchObject({ isDefault: true });
  });

  it("records opening stock: balances, value at cost, and the ledger", async () => {
    const recorded = await count({
      warehouseId: store.id,
      note: "First count",
      lines: [
        { variantId: rose, quantity: "10", unitCost: "125.50" },
        { variantId: sandal, quantity: "40" },
      ],
    });
    expect(recorded.status).toBe(201);
    expect(recorded.json).toMatchObject({ lines: 2 });

    const stock = await call(listStock, `/api/v1/stock-balances?warehouseId=${store.id}`, as());
    expect(stock.status).toBe(200);
    expect(
      (
        stock.json.data as {
          sku: string;
          qtyOnHand: number;
          avgCost: number;
          value: number;
          low: boolean;
        }[]
      ).map((r) => [r.sku, r.qtyOnHand, r.avgCost, r.value, r.low]),
    ).toEqual([
      ["ROSE-50", 10, 125.5, 1255, false],
      ["SAND-1", 40, 30, 1200, true], // the purchase price; 40 is under the 50 minimum
    ]);

    const low = await call(listStock, "/api/v1/stock-balances?low=true", as());
    expect((low.json.data as { sku: string }[]).map((r) => r.sku)).toEqual(["SAND-1"]);
    const found = await call(listStock, "/api/v1/stock-balances?q=rose", as());
    expect((found.json.data as { sku: string }[]).map((r) => r.sku)).toEqual(["ROSE-50"]);

    const ledger = await call(listLedger, `/api/v1/inventory-transactions?variantId=${rose}`, as());
    expect(ledger.status).toBe(200);
    expect(ledger.json.nextBefore).toBeNull();
    expect(ledger.json.data).toMatchObject([
      {
        txnType: "opening",
        qtyIn: 10,
        qtyOut: 0,
        unitCost: 125.5,
        balanceAfter: 10,
        note: "First count",
        sourceType: "opening_stock",
        sourceId: recorded.json.id,
        warehouseName: "Shop floor",
        item: { productName: "Rose oil", sku: "ROSE-50" },
      },
    ]);
  });

  it("counts an item once per warehouse, even when asked at the same time", async () => {
    const again = await count({
      warehouseId: store.id,
      lines: [{ variantId: rose, quantity: "1" }],
    });
    expect(again.status).toBe(422);
    expect(again.json.error).toMatchObject({
      details: {
        issues: [
          {
            path: "lines.0.variantId",
            message: "This item already has stock movements at this warehouse.",
          },
        ],
      },
    });

    // Five counts of the same item in a new warehouse at once: one gets in.
    const annex = await addWarehouse({ branchId: main, name: "Annex" });
    const annexId = (annex.json as unknown as Warehouse).id;
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        count({ warehouseId: annexId, lines: [{ variantId: sandal, quantity: "7" }] }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422, 422, 422, 422]);
    const stock = await call(listStock, `/api/v1/stock-balances?warehouseId=${annexId}`, as());
    expect((stock.json.data as { qtyOnHand: number }[]).map((r) => r.qtyOnHand)).toEqual([7]);
    const ledger = await call(
      listLedger,
      `/api/v1/inventory-transactions?warehouseId=${annexId}`,
      as(),
    );
    expect((ledger.json.data as unknown[]).length).toBe(1);
  });

  it("pages the ledger, newest first", async () => {
    const first = await call(listLedger, "/api/v1/inventory-transactions?limit=2", as());
    const page = first.json.data as { seq: number }[];
    expect(page).toHaveLength(2);
    expect(page[0]!.seq).toBeGreaterThan(page[1]!.seq);
    const next = await call(
      listLedger,
      `/api/v1/inventory-transactions?limit=2&before=${first.json.nextBefore}`,
      as(),
    );
    expect((next.json.data as { seq: number }[])[0]!.seq).toBeLessThan(page[1]!.seq);
  });

  it("the negative-stock rule: off by default, switched by an admin", async () => {
    const before = await call(getSettings, "/api/v1/inventory-settings", as());
    expect(before.json).toEqual({ allowNegativeStock: false });
    const changed = await call(patchSettings, "/api/v1/inventory-settings", {
      ...as(),
      method: "PATCH",
      body: { allowNegativeStock: true },
    });
    expect(changed.status).toBe(200);
    expect(changed.json).toEqual({ allowNegativeStock: true });
  });

  it("removes only an empty warehouse", async () => {
    const full = await call(deleteWarehouse, `/api/v1/warehouses/${store.id}`, {
      ...as(),
      method: "DELETE",
      params: { id: store.id },
    });
    expect(full.status).toBe(409);
    expect(full.json.error).toMatchObject({
      message: "This warehouse still holds stock; move it out first.",
    });
    const list = await call(listWarehouses, "/api/v1/warehouses", as());
    const godown = (list.json.data as Warehouse[]).find((w) => w.code === "GD-1")!;
    const gone = await call(deleteWarehouse, `/api/v1/warehouses/${godown.id}`, {
      ...as(),
      method: "DELETE",
      params: { id: godown.id },
    });
    expect(gone.status).toBe(204);
    const missing = await call(getWarehouse, `/api/v1/warehouses/${godown.id}`, {
      ...as(),
      params: { id: godown.id },
    });
    expect(missing.status).toBe(404);
  });

  it("needs the Inventory module, and stays inside the business", async () => {
    const starter = await call(listWarehouses, "/api/v1/warehouses", {
      token: tara.token,
      tenantId: tiny,
    });
    expect(starter.status).toBe(403);
    expect(starter.json.error).toMatchObject({ code: "MODULE_NOT_ENTITLED" });

    const outsider = await call(listStock, "/api/v1/stock-balances", {
      token: tara.token,
      tenantId: saffron,
    });
    expect(outsider.status).toBe(403);
    const theirs = await call(getWarehouse, `/api/v1/warehouses/${store.id}`, {
      token: tara.token,
      tenantId: tiny,
      params: { id: store.id },
    });
    expect(theirs.status).toBe(403);
  });
});
