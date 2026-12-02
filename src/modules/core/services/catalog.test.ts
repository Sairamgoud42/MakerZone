import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { createService, getService, listServices, updateService } from "./catalog";

const row = (over: Record<string, unknown> = {}) => ({
  id: "sv-1",
  category_id: "c-1",
  name: "Haircut",
  description: null,
  duration_min: 45,
  buffer_before_min: 0,
  buffer_after_min: 10,
  price: "450.00",
  sac_code: "999721",
  is_online_bookable: true,
  updated_at: "2026-12-02T10:00:00Z",
  service_branches: [{ branch_id: "b-2", is_offered: true, price_override: "500.00" }],
  ...over,
});

function client({
  rows = [row()] as unknown[],
  rpc = { data: null as unknown, error: null as unknown },
} = {}) {
  const calls: [string, ...unknown[]][] = [];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "ilike", "limit"]) {
    query[method] = vi.fn((...args: unknown[]) => {
      calls.push([method, ...args]);
      return query;
    });
  }
  query.maybeSingle = vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null });
  query.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    calls,
    rpc: rpcFn,
    client: { from: vi.fn(() => query), rpc: rpcFn } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

describe("listServices", () => {
  it("turns numeric strings into numbers and maps branch exceptions", async () => {
    const [service] = await listServices(client().client, "t-1");
    expect(service).toMatchObject({
      price: 450,
      durationMin: 45,
      bufferAfterMin: 10,
      branches: [{ branchId: "b-2", isOffered: true, price: 500 }],
    });
  });

  it("escapes LIKE wildcards in the search", async () => {
    const c = client();
    await listServices(c.client, "t-1", { q: "50%_off" });
    expect(c.calls).toContainEqual(["ilike", "name", "%50\\%\\_off%"]);
  });

  it("drops services not offered at the branch", async () => {
    const c = client({
      rows: [
        row(),
        row({
          id: "sv-2",
          service_branches: [{ branch_id: "b-2", is_offered: false, price_override: null }],
        }),
      ],
    });
    const services = await listServices(c.client, "t-1", { branchId: "b-2" });
    expect(services.map((s) => s.id)).toEqual(["sv-1"]);
  });
});

describe("getService", () => {
  it("is NOT_FOUND when RLS hides it", async () => {
    await rejectsWith(
      getService(client({ rows: [] }).client, "t-1", "sv-1"),
      (e) => e.code === "NOT_FOUND",
    );
  });
});

describe("writes", () => {
  it("sends snake_case columns and branch exceptions", async () => {
    const c = client({ rpc: { data: "sv-new", error: null } });
    await createService(c.client, "t-1", {
      name: "Haircut",
      durationMin: 45,
      price: 450,
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
      isOnlineBookable: true,
      branches: [{ branchId: "b-2", isOffered: false, price: null }],
    });
    expect(c.rpc).toHaveBeenCalledWith("create_service", {
      p_tenant_id: "t-1",
      p_data: {
        name: "Haircut",
        duration_min: 45,
        price: 450,
        buffer_before_min: 0,
        buffer_after_min: 0,
        is_online_bookable: true,
        branches: [{ branch_id: "b-2", is_offered: false, price: null }],
      },
    });
  });

  it("explains that the catalogue needs all branches", async () => {
    const c = client({
      rpc: { data: null, error: { code: "42501", message: "this needs access to all branches" } },
    });
    await rejectsWith(
      updateService(c.client, "sv-1", { price: 500 }),
      (e) =>
        e.code === "FORBIDDEN" &&
        e.message === "Only people who manage every branch can change the catalogue.",
    );
  });

  it("puts a duplicate name on the name field", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "services_name_key"',
        },
      },
    });
    await rejectsWith(
      updateService(c.client, "sv-1", { name: "Haircut" }),
      (e) =>
        e.code === "CONFLICT" &&
        e.message === "This category already has a service with this name.",
    );
  });

  it("puts a bad category on the category field", async () => {
    const c = client({
      rpc: { data: null, error: { code: "22023", message: "choose a category of this business" } },
    });
    await rejectsWith(
      updateService(c.client, "sv-1", { categoryId: "c-9" }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        JSON.stringify(e.details) ===
          JSON.stringify({
            issues: [{ path: "categoryId", message: "Choose a category of this business." }],
          }),
    );
  });
});
