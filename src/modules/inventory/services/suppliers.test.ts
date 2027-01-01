import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createSupplierSchema, listSuppliersQuerySchema, updateSupplierSchema } from "../suppliers";
import { inventoryError, splitFieldMessage } from "./errors";
import { createSupplier, getSupplier, listSuppliers, updateSupplier } from "./suppliers";

const ROW = {
  id: "s-1",
  code: "SUP-1",
  name: "Kerala Oils",
  contact_person: null,
  phone_e164: "+919876543210",
  email: null,
  gstin: "32ABCDE1234F1Z5",
  state_code: "32",
  address: { city: "Kochi" },
  payment_terms_days: 30,
  notes: null,
  is_active: true,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
};

/** A Supabase client whose suppliers table answers with `rows`; calls are recorded. */
function client(rows: unknown[] = [ROW], rpc = { data: null as unknown, error: null as unknown }) {
  const calls: [string, ...unknown[]][] = [];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "or", "range"]) {
    query[method] = vi.fn((...args: unknown[]) => {
      calls.push([method, ...args]);
      return query;
    });
  }
  query.maybeSingle = vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null });
  query.then = (resolve: (v: unknown) => unknown) =>
    resolve({ data: rows, error: null, count: rows.length });
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    calls,
    rpc: rpcFn,
    client: { from: vi.fn(() => query), rpc: rpcFn } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("suppliers", () => {
  it("lists active suppliers by name, searching every contact detail", async () => {
    const c = client();
    const page = await listSuppliers(
      c.client,
      "t-1",
      listSuppliersQuerySchema.parse({ q: "98765", page: "2" }),
    );
    expect(page).toMatchObject({ total: 1, page: 2, pageSize: 25 });
    expect(page.items[0]).toEqual({
      id: "s-1",
      code: "SUP-1",
      name: "Kerala Oils",
      contactPerson: null,
      phone: "+919876543210",
      email: null,
      gstin: "32ABCDE1234F1Z5",
      stateCode: "32",
      address: { city: "Kochi" },
      paymentTermsDays: 30,
      notes: null,
      isActive: true,
      createdAt: "2027-01-01T00:00:00Z",
      updatedAt: "2027-01-01T00:00:00Z",
    });
    expect(c.calls).toContainEqual(["eq", "is_active", true]);
    const or = c.calls.find(([m]) => m === "or")?.[1] as string;
    expect(or).toContain('name.ilike."%98765%"');
    expect(or).toContain('phone_e164.like."%98765%"');
    expect(c.calls).toContainEqual(["range", 25, 49]);

    const all = client();
    await listSuppliers(
      all.client,
      "t-1",
      listSuppliersQuerySchema.parse({ status: "all", q: "ab" }),
    );
    expect(all.calls.some(([m, col]) => m === "eq" && col === "is_active")).toBe(false);
    // Fewer than 3 digits: no phone search.
    expect(all.calls.find(([m]) => m === "or")?.[1]).not.toContain("phone_e164");
  });

  it("is NOT_FOUND when missing or out of sight", async () => {
    await rejectsWith(getSupplier(client([]).client, "t-1", "s-9"), (e) => e.code === "NOT_FOUND");
  });

  it("sends the database's names, only for the fields given", async () => {
    const c = client([], { data: "s-2", error: null });
    await expect(
      createSupplier(
        c.client,
        "t-1",
        createSupplierSchema.parse({ name: "Mysore Traders", gstin: "29ABCDE1234F1Z5", code: "" }),
      ),
    ).resolves.toBe("s-2");
    expect(c.rpc).toHaveBeenCalledWith("create_supplier", {
      p_tenant_id: "t-1",
      p_data: { name: "Mysore Traders", code: null, gstin: "29ABCDE1234F1Z5", state_code: "29" },
    });

    const u = client();
    await updateSupplier(
      u.client,
      "s-1",
      updateSupplierSchema.parse({ contactPerson: "", paymentTermsDays: "15", isActive: false }),
    );
    expect(u.rpc).toHaveBeenCalledWith("update_supplier", {
      p_supplier_id: "s-1",
      p_changes: { contact_person: null, payment_terms_days: 15, is_active: false },
    });
  });

  it("puts database problems on their fields", () => {
    expect(splitFieldMessage("phone_e164: enter a valid phone number")).toEqual({
      path: "phone",
      message: "Enter a valid phone number.",
    });
    expect(splitFieldMessage("payment_terms_days: use whole days from 0 to 365")).toEqual({
      path: "paymentTermsDays",
      message: "Use whole days from 0 to 365.",
    });
    const duplicate = inventoryError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "suppliers_gstin_key"',
      details: "",
      hint: "",
    });
    expect(duplicate.code).toBe("CONFLICT");
    expect(duplicate.message).toBe("Another supplier has this GSTIN.");
    expect(duplicate.details).toMatchObject({ issues: [{ path: "gstin" }] });
  });
});
