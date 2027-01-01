/**
 * Task 13.6: goods receipts through the real API and PostgREST. (The
 * database's rules and who may do what are covered by pgTAP 107.)
 *
 *   Mira owns "Marigold" (Professional: Inventory) with Rose oil and Sandal
 *   soap, a warehouse, a supplier and an approved purchase order for 10 Rose
 *   oil at 100 and 5 Sandal soap. Ravi owns "Rosewood"; Tara owns "Tiny" on
 *   Starter, which has no Inventory.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getReceipt } from "@/app/api/v1/goods-receipts/[id]/route";
import { GET as listReceipts, POST as postReceipt } from "@/app/api/v1/goods-receipts/route";
import { GET as listLedger } from "@/app/api/v1/inventory-transactions/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as approve } from "@/app/api/v1/purchase-orders/[id]/approve/route";
import { GET as getOrder } from "@/app/api/v1/purchase-orders/[id]/route";
import { POST as postOrder } from "@/app/api/v1/purchase-orders/route";
import { GET as listStock } from "@/app/api/v1/stock-balances/route";
import { POST as postSupplier } from "@/app/api/v1/suppliers/route";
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

interface Receipt {
  id: string;
  grnNumber: string;
  purchaseOrderId: string | null;
  poNumber: string | null;
  supplierId: string;
  warehouseId: string;
  supplierRef: string | null;
  subtotal: number;
  lines: { variantId: string; quantity: number; unitCost: number; amount: number }[];
}

describe.skipIf(!INTEGRATION)("goods receipts", () => {
  let mira: TestUser, ravi: TestUser, tara: TestUser;
  let marigold: string, rosewood: string, tiny: string;
  let rose: string, sandal: string, shop: string, supplier: string, order: string, draft: string;
  let first: Receipt;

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
  const created = async (handler: unknown, path: string, body: unknown) => {
    const res = await call(handler, path, { ...as(), method: "POST", body });
    if (res.status !== 201) throw new Error(`${path}: ${res.status} ${res.text}`);
    return res.json;
  };
  const receive = (body: unknown) =>
    call(postReceipt, "/api/v1/goods-receipts", { ...as(), method: "POST", body });
  const onHand = async () => {
    const res = await call(listStock, `/api/v1/stock-balances?warehouseId=${shop}`, as());
    return Object.fromEntries(
      (res.json.data as { variantId: string; qtyOnHand: number; avgCost: number }[]).map((r) => [
        r.variantId,
        [r.qtyOnHand, r.avgCost],
      ]),
    );
  };

  beforeAll(async () => {
    [mira, ravi, tara] = await Promise.all([
      createUser("mira"),
      createUser("ravi"),
      createUser("tara"),
    ]);
    [marigold, rosewood, tiny] = await Promise.all([
      provision(mira, "Marigold", "professional"),
      provision(ravi, "Rosewood", "professional"),
      provision(tara, "Tiny", "starter"),
    ]);
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", marigold)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;

    const product = async (name: string, variant: Record<string, string>) =>
      (
        (
          await created(postProduct, "/api/v1/products", {
            name,
            variants: [{ sellingPrice: "300", ...variant }],
          })
        ).variants as { id: string }[]
      )[0]!.id;
    [rose, sandal] = await Promise.all([
      product("Rose oil", { sku: "ROSE-50", purchasePrice: "120" }),
      product("Sandal soap", { sku: "SAND-1", purchasePrice: "30" }),
    ]);
    shop = String(
      (
        await created(postWarehouse, "/api/v1/warehouses", {
          branchId: branch.data.id,
          name: "Shop floor",
          code: "WH-1",
        })
      ).id,
    );
    supplier = String(
      (await created(postSupplier, "/api/v1/suppliers", { name: "Mysore Sandal Traders" })).id,
    );
    const orderFor = async (lines: unknown[]) =>
      String(
        (
          await created(postOrder, "/api/v1/purchase-orders", {
            supplierId: supplier,
            warehouseId: shop,
            lines,
          })
        ).id,
      );
    order = await orderFor([
      { variantId: rose, quantity: 10, unitCost: "100" },
      { variantId: sandal, quantity: 5 },
    ]);
    draft = await orderFor([{ variantId: rose, quantity: 1 }]);
    const approved = await call(approve, `/api/v1/purchase-orders/${order}/approve`, {
      ...as(),
      method: "POST",
      params: { id: order },
    });
    if (approved.status !== 200) throw new Error(approved.text);
  }, 90_000);

  it("refuses goods against a draft order", async () => {
    const res = await receive({
      purchaseOrderId: draft,
      lines: [{ variantId: rose, quantity: 1 }],
    });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({
      message: "Approve this purchase order before receiving goods against it.",
    });
  });

  it("receives part of an order: stock in at the order's cost, the order partly received", async () => {
    const res = await receive({
      purchaseOrderId: order,
      supplierRef: "DC-101",
      lines: [{ variantId: rose, quantity: "4" }],
    });
    expect(res.status).toBe(201);
    first = res.json as unknown as Receipt;
    expect(first.grnNumber).toMatch(/^GRN\/\d{2}-\d{2}\/0001$/);
    expect(first).toMatchObject({
      purchaseOrderId: order,
      supplierId: supplier,
      warehouseId: shop,
      supplierRef: "DC-101",
      subtotal: 400,
    });
    expect(first.poNumber).toMatch(/^PO\//);
    expect(first.lines.map((l) => [l.variantId, l.quantity, l.unitCost])).toEqual([[rose, 4, 100]]);

    expect((await onHand())[rose]).toEqual([4, 100]);
    const po = await call(getOrder, `/api/v1/purchase-orders/${order}`, {
      ...as(),
      params: { id: order },
    });
    expect(po.json.status).toBe("partially_received");
    expect(
      (po.json.lines as { variantId: string; qtyReceived: number }[]).map((l) => l.qtyReceived),
    ).toEqual([4, 0]);

    const ledger = await call(listLedger, `/api/v1/inventory-transactions?variantId=${rose}`, as());
    expect(ledger.json.data).toEqual([
      expect.objectContaining({
        txnType: "grn",
        qtyIn: 4,
        sourceType: "goods_receipt",
        sourceId: first.id,
        note: first.grnNumber,
      }),
    ]);
  });

  it("won't take more than is still to come, on the line", async () => {
    const res = await receive({
      purchaseOrderId: order,
      lines: [{ variantId: rose, quantity: 7 }],
    });
    expect(res.status).toBe(422);
    expect(res.json.error).toMatchObject({
      message: "Only 6 left to receive.",
      details: { issues: [{ path: "lines.0.quantity" }] },
    });
    const future = await receive({
      purchaseOrderId: order,
      receivedDate: "2099-01-01",
      lines: [{ variantId: rose, quantity: 1 }],
    });
    expect(future.status).toBe(422);
    expect(future.json.error).toMatchObject({ details: { issues: [{ path: "receivedDate" }] } });
  });

  it("receives the rest: the order is received and the average cost moves", async () => {
    const res = await receive({
      purchaseOrderId: order,
      lines: [
        { variantId: rose, quantity: 6, unitCost: "110" },
        { variantId: sandal, quantity: 5 },
      ],
    });
    expect(res.status).toBe(201);
    // Sandal soap had no cost on the order: its purchase price.
    expect(res.json).toMatchObject({ subtotal: 810 });
    expect(await onHand()).toEqual({ [rose]: [10, 106], [sandal]: [5, 30] });
    const po = await call(getOrder, `/api/v1/purchase-orders/${order}`, {
      ...as(),
      params: { id: order },
    });
    expect(po.json.status).toBe("received");
    const more = await receive({
      purchaseOrderId: order,
      lines: [{ variantId: rose, quantity: 1 }],
    });
    expect(more.status).toBe(409);
  });

  it("receives without an order, from a supplier into a warehouse", async () => {
    const missing = await receive({ lines: [{ variantId: sandal, quantity: 1 }] });
    expect(missing.status).toBe(422);
    const res = await receive({
      supplierId: supplier,
      warehouseId: shop,
      lines: [{ variantId: sandal, quantity: 3, unitCost: "28" }],
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ purchaseOrderId: null, poNumber: null, subtotal: 84 });
    expect(res.json.grnNumber).toMatch(/\/0003$/);
    expect((await onHand())[sandal]).toEqual([8, 29.25]);
  });

  it("lists receipts newest first, by order, number or the supplier's reference", async () => {
    const list = async (search = "") => {
      const res = await call(listReceipts, `/api/v1/goods-receipts${search}`, as());
      expect(res.status).toBe(200);
      return res.json as unknown as { items: Receipt[]; total: number };
    };
    expect((await list()).total).toBe(3);
    expect((await list(`?purchaseOrderId=${order}`)).total).toBe(2);
    expect((await list("?q=dc-101")).items.map((r) => r.id)).toEqual([first.id]);
    const one = await call(getReceipt, `/api/v1/goods-receipts/${first.id}`, {
      ...as(),
      params: { id: first.id },
    });
    expect(one.status).toBe(200);
    expect(one.json.grnNumber).toBe(first.grnNumber);
  });

  it("is a business's own, and needs Inventory", async () => {
    const other = await call(getReceipt, `/api/v1/goods-receipts/${first.id}`, {
      token: ravi.token,
      tenantId: rosewood,
      params: { id: first.id },
    });
    expect(other.status).toBe(404);
    const foreign = await call(postReceipt, "/api/v1/goods-receipts", {
      token: ravi.token,
      tenantId: rosewood,
      method: "POST",
      body: { purchaseOrderId: order, lines: [{ variantId: rose, quantity: 1 }] },
    });
    expect(foreign.status).toBe(422);

    const starter = await call(listReceipts, "/api/v1/goods-receipts", {
      token: tara.token,
      tenantId: tiny,
    });
    expect(starter.status).toBe(403);
    expect(starter.json.error?.code).toBe("MODULE_NOT_ENTITLED");
  });
});
