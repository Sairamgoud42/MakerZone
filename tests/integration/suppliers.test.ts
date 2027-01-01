/**
 * Task 13.4: suppliers through the real API and PostgREST. (The database's
 * rules and who may do what are covered by pgTAP 105.)
 *
 *   Mira owns "Marigold" and Ravi "Rosewood" (both Professional: Inventory).
 *   Tara owns "Tiny" on Starter, which has no Inventory.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as deleteSupplier,
  GET as getSupplier,
  PATCH as patchSupplier,
} from "@/app/api/v1/suppliers/[id]/route";
import { GET as listSuppliers, POST as postSupplier } from "@/app/api/v1/suppliers/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

interface Supplier {
  id: string;
  code: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  stateCode: string | null;
  address: Record<string, string>;
  paymentTermsDays: number | null;
  isActive: boolean;
}

describe.skipIf(!INTEGRATION)("suppliers", () => {
  let mira: TestUser, ravi: TestUser, tara: TestUser;
  let marigold: string, rosewood: string, tiny: string;
  let kerala: Supplier, mysore: Supplier;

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
  const add = (body: unknown) =>
    call(postSupplier, "/api/v1/suppliers", { ...as(), method: "POST", body });
  const list = async (search = "") => {
    const res = await call(listSuppliers, `/api/v1/suppliers${search}`, as());
    expect(res.status).toBe(200);
    return res.json as unknown as { items: Supplier[]; total: number };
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
  }, 60_000);

  it("adds suppliers: a name is enough, codes count up, GSTINs give the GST state", async () => {
    const first = await add({ name: "Kerala Oils" });
    expect(first.status).toBe(201);
    kerala = first.json as unknown as Supplier;
    expect(kerala).toMatchObject({ code: "SUP-1", isActive: true, gstin: null, address: {} });

    const second = await add({
      name: "Mysore Sandal Traders",
      contactPerson: "Ramesh",
      phone: "98765 43210",
      email: "Sales@Mysore.Example",
      gstin: "29abcde1234f1z5",
      address: { line1: "12 MG Road", city: "Mysuru" },
      paymentTermsDays: "30",
    });
    expect(second.status).toBe(201);
    mysore = second.json as unknown as Supplier;
    expect(mysore).toMatchObject({
      code: "SUP-2",
      phone: "+919876543210",
      email: "sales@mysore.example",
      gstin: "29ABCDE1234F1Z5",
      stateCode: "29",
      paymentTermsDays: 30,
      address: { line1: "12 MG Road", city: "Mysuru" },
    });
  });

  it("refuses a name, code or GSTIN another supplier has, on its field", async () => {
    const name = await add({ name: "KERALA OILS" });
    expect(name.status).toBe(409);
    expect(name.json.error).toMatchObject({
      message: "Another supplier already has this name.",
      details: { issues: [{ path: "name" }] },
    });
    const gstin = await add({ name: "Other", gstin: "29ABCDE1234F1Z5" });
    expect(gstin.status).toBe(409);
    expect(gstin.json.error).toMatchObject({ details: { issues: [{ path: "gstin" }] } });
    const code = await add({ name: "Other", code: "sup-1" });
    expect(code.status).toBe(409);
    expect(code.json.error).toMatchObject({ details: { issues: [{ path: "code" }] } });

    const paths = async (body: unknown) => {
      const res = await add(body);
      expect(res.status).toBe(422);
      return (
        res.json.error as unknown as { details: { issues: { path: string }[] } }
      ).details.issues.map((i) => i.path);
    };
    expect(await paths({ name: "Other", phone: "123" })).toEqual(["phone"]);
    expect(await paths({ name: "Other", stateCode: "29", gstin: "27ABCDE1234F1Z5" })).toEqual([
      "stateCode",
    ]);
  });

  it("finds suppliers by name, phone digits or GSTIN, active ones by default", async () => {
    expect((await list()).items.map((s) => s.name)).toEqual([
      "Kerala Oils",
      "Mysore Sandal Traders",
    ]);
    expect((await list("?q=43210")).items.map((s) => s.code)).toEqual(["SUP-2"]);
    expect((await list("?q=abcde1234")).items.map((s) => s.code)).toEqual(["SUP-2"]);
    expect((await list("?q=oils")).items.map((s) => s.code)).toEqual(["SUP-1"]);

    const off = await call(patchSupplier, `/api/v1/suppliers/${kerala.id}`, {
      ...as(),
      method: "PATCH",
      body: { isActive: false, contactPerson: "Anil" },
      params: { id: kerala.id },
    });
    expect(off.status).toBe(200);
    expect(off.json).toMatchObject({ isActive: false, contactPerson: "Anil", code: "SUP-1" });
    expect((await list()).items.map((s) => s.code)).toEqual(["SUP-2"]);
    expect((await list("?status=inactive")).items.map((s) => s.code)).toEqual(["SUP-1"]);
    const all = await list("?status=all&pageSize=1&page=2");
    expect(all.total).toBe(2);
    expect(all.items.map((s) => s.code)).toEqual(["SUP-2"]);
  });

  it("changes and clears details", async () => {
    const res = await call(patchSupplier, `/api/v1/suppliers/${mysore.id}`, {
      ...as(),
      method: "PATCH",
      body: { contactPerson: "", paymentTermsDays: null, gstin: "27ABCDE1234F1Z5" },
      params: { id: mysore.id },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      contactPerson: null,
      paymentTermsDays: null,
      gstin: "27ABCDE1234F1Z5",
      stateCode: "27",
    });
    const empty = await call(patchSupplier, `/api/v1/suppliers/${mysore.id}`, {
      ...as(),
      method: "PATCH",
      body: {},
      params: { id: mysore.id },
    });
    expect(empty.status).toBe(422);
  });

  it("is the business's own, and needs a plan with Inventory", async () => {
    const other = await call(getSupplier, `/api/v1/suppliers/${mysore.id}`, {
      token: ravi.token,
      tenantId: rosewood,
      params: { id: mysore.id },
    });
    expect(other.status).toBe(404);
    const theirs = await call(listSuppliers, "/api/v1/suppliers?status=all", {
      token: ravi.token,
      tenantId: rosewood,
    });
    expect(theirs.json).toMatchObject({ items: [], total: 0 });
    const change = await call(patchSupplier, `/api/v1/suppliers/${mysore.id}`, {
      token: ravi.token,
      tenantId: rosewood,
      method: "PATCH",
      body: { name: "Mine now" },
      params: { id: mysore.id },
    });
    expect(change.status).toBe(404);

    const starter = await call(listSuppliers, "/api/v1/suppliers", {
      token: tara.token,
      tenantId: tiny,
    });
    expect(starter.status).toBe(403);
    expect(starter.json.error).toMatchObject({ code: "MODULE_NOT_ENTITLED" });
  });

  it("removes a supplier; its name and code are free again", async () => {
    const gone = await call(deleteSupplier, `/api/v1/suppliers/${kerala.id}`, {
      ...as(),
      method: "DELETE",
      params: { id: kerala.id },
    });
    expect(gone.status).toBe(204);
    const read = await call(getSupplier, `/api/v1/suppliers/${kerala.id}`, {
      ...as(),
      params: { id: kerala.id },
    });
    expect(read.status).toBe(404);
    const again = await add({ name: "Kerala Oils", code: "SUP-1" });
    expect(again.status).toBe(201);
  });
});
