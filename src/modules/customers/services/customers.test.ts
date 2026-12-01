import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  createCustomer,
  deleteCustomer,
  getCustomer,
  searchCustomers,
  updateCustomer,
} from "./customers";

function client({
  rpc = { data: null as unknown, error: null as unknown },
  row = null as unknown,
} = {}) {
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  const from = vi.fn(() => query);
  return {
    rpc: rpcFn,
    query,
    client: { rpc: rpcFn, from } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("searchCustomers", () => {
  it("pages through search_customers and maps rows", async () => {
    const c = client({
      rpc: {
        data: {
          total: 30,
          items: [
            {
              id: "c-1",
              code: null,
              full_name: "Asha Rao",
              phone_e164: "+919876543210",
              email: null,
              created_at: "2026-12-02T10:00:00Z",
            },
          ],
        },
        error: null,
      },
    });
    const page = await searchCustomers(c.client, "t-1", { q: "asha", page: 2, pageSize: 25 });
    expect(c.rpc).toHaveBeenCalledWith("search_customers", {
      p_tenant_id: "t-1",
      p_query: "asha",
      p_limit: 25,
      p_offset: 25,
    });
    expect(page).toEqual({
      items: [
        {
          id: "c-1",
          code: null,
          fullName: "Asha Rao",
          phone: "+919876543210",
          email: null,
          createdAt: "2026-12-02T10:00:00Z",
        },
      ],
      total: 30,
      page: 2,
      pageSize: 25,
    });
  });

  it("refuses an unexpected shape", async () => {
    await rejectsWith(
      searchCustomers(client({ rpc: { data: { items: 1 }, error: null } }).client, "t-1", {
        page: 1,
        pageSize: 25,
      }),
      (e) => e.code === "INTERNAL",
    );
  });
});

describe("getCustomer", () => {
  it("is NOT_FOUND when RLS hides the customer", async () => {
    await rejectsWith(getCustomer(client().client, "t-1", "c-1"), (e) => e.code === "NOT_FOUND");
  });

  it("scopes the read to the active business", async () => {
    const c = client({
      row: {
        id: "c-1",
        code: "A1",
        full_name: "Asha",
        phone_e164: null,
        email: null,
        gender: "female",
        dob: null,
        anniversary: null,
        address: { city: "Pune" },
        notes: null,
        marketing_consent: false,
        consent_at: null,
        source: "manual",
        created_at: "2026-12-02T10:00:00Z",
        updated_at: "2026-12-02T10:00:00Z",
      },
    });
    const customer = await getCustomer(c.client, "t-1", "c-1");
    expect(c.query.eq).toHaveBeenCalledWith("tenant_id", "t-1");
    expect(customer).toMatchObject({
      fullName: "Asha",
      gender: "female",
      address: { city: "Pune" },
    });
  });
});

describe("writes", () => {
  it("sends snake_case columns with the source", async () => {
    const c = client({ rpc: { data: "c-new", error: null } });
    const id = await createCustomer(c.client, "t-1", {
      fullName: "Asha",
      phone: "+919876543210",
      email: null,
      marketingConsent: true,
    });
    expect(id).toBe("c-new");
    expect(c.rpc).toHaveBeenCalledWith("create_customer", {
      p_tenant_id: "t-1",
      p_data: {
        full_name: "Asha",
        phone_e164: "+919876543210",
        email: null,
        marketing_consent: true,
        source: "manual",
      },
    });
  });

  it("sends only the changed fields on update", async () => {
    const c = client();
    await updateCustomer(c.client, "c-1", { notes: null });
    expect(c.rpc).toHaveBeenCalledWith("update_customer", {
      p_customer_id: "c-1",
      p_changes: { notes: null },
    });
  });

  it("turns a duplicate into 409 naming the existing customer", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "MZ017",
          message: "a customer with this phone already exists",
          details: '{"field" : "phone", "customer_id" : "c-9", "name" : "Asha Rao"}',
        },
      },
    });
    await rejectsWith(
      createCustomer(c.client, "t-1", { fullName: "Asha", marketingConsent: false }),
      (e) =>
        e.code === "CONFLICT" &&
        e.message === "Asha Rao already has this phone number." &&
        JSON.stringify(e.details) ===
          JSON.stringify({
            issues: [{ path: "phone", message: "Asha Rao already has this phone number." }],
            duplicate: { id: "c-9", name: "Asha Rao", field: "phone" },
          }),
    );
  });

  it("turns the plan limit into QUOTA_EXCEEDED", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "MZ016",
          message: "limit",
          details: '{"metric" : "customers", "limit" : 1000}',
        },
      },
    });
    await rejectsWith(
      createCustomer(c.client, "t-1", { fullName: "Asha", marketingConsent: false }),
      (e) =>
        e.code === "QUOTA_EXCEEDED" &&
        e.message === "Your plan allows 1,000 customers. Upgrade to add more.",
    );
  });

  it.each([
    ["P0002", "NOT_FOUND"],
    ["42501", "FORBIDDEN"],
    ["MZ005", "FORBIDDEN"],
  ])("maps %s to %s on delete", async (code, expected) => {
    const c = client({ rpc: { data: null, error: { code, message: "no" } } });
    await rejectsWith(deleteCustomer(c.client, "c-1"), (e) => e.code === expected);
  });

  it("puts a unique-index clash on the field", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "customers_code_key"',
        },
      },
    });
    await rejectsWith(
      updateCustomer(c.client, "c-1", { code: "A1" }),
      (e) => e.code === "CONFLICT" && e.message === "Another customer already has this code.",
    );
  });
});
