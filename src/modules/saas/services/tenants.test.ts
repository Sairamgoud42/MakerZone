import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { listTenants, setTenantStatus } from "./tenants";

const client = (result: { data: unknown; error: unknown }) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const row = {
  id: "t-1",
  slug: "glow",
  display_name: "Glow",
  legal_name: "Glow Pvt Ltd",
  business_type: "salon",
  status: "active",
  created_at: "2026-12-01T06:00:00+00:00",
  owner_email: "asha@example.com",
  plan_key: "growth",
  subscription_status: "trialing",
  trial_ends_at: "2026-12-15T06:00:00+00:00",
  member_count: 3,
};

describe("listTenants", () => {
  it("passes filters through and maps the page", async () => {
    const c = client({ data: { data: [row], next_cursor: "x|y" }, error: null });
    const page = await listTenants(c.client, { search: "glow", status: "active", limit: 10 });
    expect(c.rpc).toHaveBeenCalledWith("admin_list_tenants", {
      p_search: "glow",
      p_status: "active",
      p_limit: 10,
      p_cursor: undefined,
    });
    expect(page).toEqual({
      data: [
        expect.objectContaining({
          displayName: "Glow",
          ownerEmail: "asha@example.com",
          memberCount: 3,
        }),
      ],
      nextCursor: "x|y",
    });
  });

  it("maps a bad cursor to VALIDATION_FAILED", async () => {
    const c = client({ data: null, error: { code: "MZ011", message: "invalid cursor" } });
    await expect(
      listTenants(c.client, { search: undefined, limit: 10, cursor: "x" }),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
  });
});

describe("setTenantStatus", () => {
  it.each([
    ["MZ008", "CONFLICT"],
    ["MZ011", "VALIDATION_FAILED"],
    ["P0002", "NOT_FOUND"],
    ["42501", "FORBIDDEN"],
  ])("maps %s to %s", async (sqlstate, code) => {
    const c = client({
      data: null,
      error: { code: sqlstate, message: "the business is already suspended" },
    });
    await expect(setTenantStatus(c.client, "t-1", "suspended", "Spam")).rejects.toMatchObject({
      code,
    });
  });

  it("sends the status and reason", async () => {
    const c = client({ data: null, error: null });
    await setTenantStatus(c.client, "t-1", "closed", "Owner asked");
    expect(c.rpc).toHaveBeenCalledWith("admin_set_tenant_status", {
      p_tenant_id: "t-1",
      p_status: "closed",
      p_reason: "Owner asked",
    });
  });
});
