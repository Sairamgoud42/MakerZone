/**
 * Task 13.5: purchase orders through the real API and PostgREST. (The
 * database's rules and who may do what are covered by pgTAP 106.)
 *
 *   Mira owns "Marigold" (Professional: Inventory) in Karnataka (29), with
 *   Rose oil (GST 18%, bought at 120) and Sandal soap (no GST rate, 30), a
 *   warehouse, and three suppliers: one in Karnataka, one in Kerala (32) and
 *   one without a GSTIN. Ravi owns "Rosewood"; Tara owns "Tiny" on Starter,
 *   which has no Inventory.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as approve } from "@/app/api/v1/purchase-orders/[id]/approve/route";
import { POST as cancel } from "@/app/api/v1/purchase-orders/[id]/cancel/route";
import { GET as getOrder, PATCH as patchOrder } from "@/app/api/v1/purchase-orders/[id]/route";
import { GET as listOrders, POST as postOrder } from "@/app/api/v1/purchase-orders/route";
import { DELETE as deleteSupplier } from "@/app/api/v1/suppliers/[id]/route";
import { POST as postSupplier } from "@/app/api/v1/suppliers/route";
import { POST as postTaxRate } from "@/app/api/v1/tax-rates/route";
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

interface Order {
  id: string;
  poNumber: string;
  status: string;
  supply: string | null;
  supplierId: string;
  subtotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  total: number;
  expectedDate: string | null;
  notes: string | null;
  cancelReason: string | null;
  lines: {
    variantId: string;
    label: string;
    quantity: number;
    unitCost: number;
    taxRate: number;
    amount: number;
    taxAmount: number;
    total: number;
  }[];
}

describe.skipIf(!INTEGRATION)("purchase orders", () => {
  let mira: TestUser, ravi: TestUser, tara: TestUser;
  let marigold: string, rosewood: string, tiny: string;
  let rose: string, sandal: string, shop: string;
  let local: string, kerala: string, cash: string;
  let first: Order;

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
  const order = (body: unknown) =>
    call(postOrder, "/api/v1/purchase-orders", { ...as(), method: "POST", body });
  const patch = (id: string, body: unknown) =>
    call(patchOrder, `/api/v1/purchase-orders/${id}`, {
      ...as(),
      method: "PATCH",
      body,
      params: { id },
    });
  const act = (handler: unknown, id: string, verb: string, body: unknown = {}) =>
    call(handler, `/api/v1/purchase-orders/${id}/${verb}`, {
      ...as(),
      method: "POST",
      body,
      params: { id },
    });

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
      .update({ state_code: "29" })
      .eq("tenant_id", marigold)
      .eq("is_default", true)
      .select("id")
      .single();
    if (branch.error) throw branch.error;

    const gst18 = await created(postTaxRate, "/api/v1/tax-rates", { name: "GST 18%", rate: "18" });
    const product = async (name: string, variant: Record<string, string>, taxRateId?: unknown) => {
      const json = await created(postProduct, "/api/v1/products", {
        name,
        ...(taxRateId ? { taxRateId } : {}),
        variants: [{ sellingPrice: "300", ...variant }],
      });
      return (json.variants as { id: string }[])[0]!.id;
    };
    [rose, sandal] = await Promise.all([
      product("Rose oil", { sku: "ROSE-50", purchasePrice: "120" }, gst18.id),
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
    const supplier = async (body: unknown) =>
      String((await created(postSupplier, "/api/v1/suppliers", body)).id);
    [local, kerala, cash] = await Promise.all([
      supplier({ name: "Mysore Sandal Traders", gstin: "29ABCDE1234F1Z5" }),
      supplier({ name: "Kerala Oils", gstin: "32ABCDE1234F1Z5" }),
      supplier({ name: "Corner Market" }),
    ]);
  }, 90_000);

  it("saves a draft with the branch's next number and the GST worked out", async () => {
    const res = await order({
      supplierId: local,
      warehouseId: shop,
      notes: "Deliver before 10 am",
      lines: [
        { variantId: rose, quantity: "10" },
        { variantId: sandal, quantity: 5 },
      ],
    });
    expect(res.status).toBe(201);
    first = res.json as unknown as Order;
    expect(first.poNumber).toMatch(/^PO\/\d{2}-\d{2}\/0001$/);
    // Same state: CGST + SGST on Rose oil at its purchase price; Sandal soap has no rate.
    expect(first).toMatchObject({
      status: "draft",
      supply: "intra",
      supplierId: local,
      subtotal: 1350,
      cgstTotal: 108,
      sgstTotal: 108,
      igstTotal: 0,
      taxTotal: 216,
      total: 1566,
      notes: "Deliver before 10 am",
    });
    expect(first.lines.map((l) => [l.label, l.unitCost, l.taxRate, l.total])).toEqual([
      ["Rose oil", 120, 18, 1416],
      ["Sandal soap", 30, 0, 150],
    ]);

    const second = await order({
      supplierId: cash,
      warehouseId: shop,
      lines: [{ variantId: rose, quantity: 1, unitCost: "100" }],
    });
    expect(second.status).toBe(201);
    // No GSTIN: no GST, and the next number.
    expect(second.json).toMatchObject({ supply: null, taxTotal: 0, total: 100 });
    expect(second.json.poNumber).toMatch(/\/0002$/);
  });

  it("puts the problems on their fields", async () => {
    const paths = async (body: unknown) => {
      const res = await order(body);
      expect(res.status).toBe(422);
      return (res.json.error as { details?: { issues?: { path: string }[] } }).details?.issues?.map(
        (i) => i.path,
      );
    };
    expect(await paths({ supplierId: local, warehouseId: shop, lines: [] })).toEqual(["lines"]);
    expect(
      await paths({
        supplierId: local,
        warehouseId: shop,
        lines: [{ variantId: crypto.randomUUID(), quantity: 1 }],
      }),
    ).toEqual(["lines.0.variantId"]);
    expect(
      await paths({
        supplierId: crypto.randomUUID(),
        warehouseId: shop,
        lines: [{ variantId: rose, quantity: 1 }],
      }),
    ).toEqual(["supplierId"]);
    expect(
      await paths({
        supplierId: local,
        warehouseId: shop,
        orderDate: "2027-01-10",
        expectedDate: "2027-01-05",
        lines: [{ variantId: rose, quantity: 1 }],
      }),
    ).toEqual(["expectedDate"]);
  });

  it("changes a draft; another supplier works the GST out again", async () => {
    const res = await patch(first.id, { supplierId: kerala, expectedDate: "2099-01-31" });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      supply: "inter",
      cgstTotal: 0,
      igstTotal: 216,
      total: 1566,
      expectedDate: "2099-01-31",
    });

    const lines = await patch(first.id, {
      lines: [{ variantId: sandal, quantity: "4", unitCost: "35.5", taxRateId: null }],
    });
    expect(lines.status).toBe(200);
    expect(lines.json).toMatchObject({ subtotal: 142, taxTotal: 0, total: 142 });
    expect((lines.json as unknown as Order).lines).toHaveLength(1);
  });

  it("approves a draft, and then it can't change", async () => {
    const res = await act(approve, first.id, "approve");
    expect(res.status).toBe(200);
    expect(res.json.status).toBe("approved");

    const again = await act(approve, first.id, "approve");
    expect(again.status).toBe(409);
    const change = await patch(first.id, { notes: "Too late" });
    expect(change.status).toBe(409);
    expect(change.json.error).toMatchObject({
      message: "Only a draft purchase order can be changed.",
    });
  });

  it("keeps a supplier with open orders, until they're cancelled", async () => {
    const remove = await call(deleteSupplier, `/api/v1/suppliers/${kerala}`, {
      ...as(),
      method: "DELETE",
      params: { id: kerala },
    });
    expect(remove.status).toBe(409);

    const res = await act(cancel, first.id, "cancel", { reason: "Found it cheaper" });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: "cancelled", cancelReason: "Found it cheaper" });
    const again = await act(cancel, first.id, "cancel");
    expect(again.status).toBe(409);

    const removed = await call(deleteSupplier, `/api/v1/suppliers/${kerala}`, {
      ...as(),
      method: "DELETE",
      params: { id: kerala },
    });
    expect(removed.status).toBe(204);
  });

  it("lists open orders by default; all, one status or a number on request", async () => {
    const list = async (search = "") => {
      const res = await call(listOrders, `/api/v1/purchase-orders${search}`, as());
      expect(res.status).toBe(200);
      return res.json as unknown as { items: Order[]; total: number };
    };
    expect((await list()).items.map((o) => o.poNumber)).toEqual([expect.stringMatching(/\/0002$/)]);
    expect((await list("?status=all")).total).toBe(2);
    expect((await list("?status=cancelled")).items.map((o) => o.id)).toEqual([first.id]);
    expect((await list("?status=all&q=0001")).items.map((o) => o.id)).toEqual([first.id]);
    expect((await list(`?status=all&supplierId=${cash}`)).total).toBe(1);
    // The removed supplier's closed order still reads, without its name.
    const closed = await call(getOrder, `/api/v1/purchase-orders/${first.id}`, {
      ...as(),
      params: { id: first.id },
    });
    expect(closed.status).toBe(200);
    expect(closed.json.supplierName).toBeNull();
  });

  it("is a business's own, and needs Inventory", async () => {
    const other = await call(getOrder, `/api/v1/purchase-orders/${first.id}`, {
      token: ravi.token,
      tenantId: rosewood,
      params: { id: first.id },
    });
    expect(other.status).toBe(404);
    const outsider = await call(listOrders, "/api/v1/purchase-orders", {
      token: ravi.token,
      tenantId: rosewood,
    });
    expect(outsider.json.total).toBe(0);

    const starter = await call(listOrders, "/api/v1/purchase-orders", {
      token: tara.token,
      tenantId: tiny,
    });
    expect(starter.status).toBe(403);
    expect(starter.json.error?.code).toBe("MODULE_NOT_ENTITLED");
  });
});
