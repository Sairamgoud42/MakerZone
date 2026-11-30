import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { provisionTenantSchema } from "../validations";
import { checkSlugAvailability, provisionTenant } from "./provisioning";

const clientWithRpc = (rpc: ReturnType<typeof vi.fn>) =>
  ({ rpc }) as unknown as SupabaseClient<Database>;

const input = provisionTenantSchema.parse({
  slug: " Glow-Salon ",
  legalName: "Glow Salon Pvt Ltd",
  displayName: "Glow Salon",
  businessType: "salon",
  currency: "inr",
});

describe("provisionTenantSchema", () => {
  it("normalises the slug and currency", () => {
    expect(input.slug).toBe("glow-salon");
    expect(input.currency).toBe("INR");
  });

  it.each(["ab", "-glow", "glow--salon", "glow_salon"])("rejects the slug %j", (slug) => {
    expect(provisionTenantSchema.safeParse({ ...input, slug }).success).toBe(false);
  });

  it("rejects unknown business types", () => {
    expect(provisionTenantSchema.safeParse({ ...input, businessType: "bakery" }).success).toBe(
      false,
    );
  });
});

describe("provisionTenant", () => {
  it("calls provision_tenant with every field and returns the new tenant", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "t-1", error: null });
    await expect(provisionTenant(clientWithRpc(rpc), input)).resolves.toEqual({
      tenantId: "t-1",
      slug: "glow-salon",
    });
    expect(rpc).toHaveBeenCalledWith("provision_tenant", {
      p_slug: "glow-salon",
      p_legal_name: "Glow Salon Pvt Ltd",
      p_display_name: "Glow Salon",
      p_business_type: "salon",
      p_plan_key: undefined,
      p_branch_name: undefined,
      p_timezone: undefined,
      p_currency: "INR",
    });
  });

  it.each([
    [
      { code: "23505", message: 'violates unique constraint "tenants_slug_key"' },
      {
        code: "CONFLICT",
        details: { issues: [{ path: "slug", message: "This address is already taken." }] },
      },
    ],
    [
      { code: "23514", message: 'violates check constraint "tenants_slug_valid"' },
      {
        code: "VALIDATION_FAILED",
        details: { issues: [{ path: "slug", message: expect.any(String) }] },
      },
    ],
    [
      { code: "23514", message: 'violates check constraint "tenant_settings_timezone_valid"' },
      {
        code: "VALIDATION_FAILED",
        details: { issues: [{ path: "timezone", message: expect.any(String) }] },
      },
    ],
    [
      { code: "MZ001", message: "limit" },
      { code: "FORBIDDEN", details: { reason: "tenant_limit_reached" } },
    ],
    [
      { code: "MZ002", message: "plan" },
      {
        code: "VALIDATION_FAILED",
        details: { issues: [{ path: "planKey", message: expect.any(String) }] },
      },
    ],
    [{ code: "28000", message: "sign in" }, { code: "UNAUTHENTICATED" }],
  ])("maps %o", async (dbError, expected) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: dbError });
    await expect(provisionTenant(clientWithRpc(rpc), input)).rejects.toMatchObject(expected);
  });
});

describe("checkSlugAvailability", () => {
  it("asks the database for well-formed slugs", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "taken", error: null });
    await expect(checkSlugAvailability(clientWithRpc(rpc), " Glow-Salon ")).resolves.toEqual({
      slug: "glow-salon",
      status: "taken",
      available: false,
    });
    expect(rpc).toHaveBeenCalledWith("slug_availability", { p_slug: "glow-salon" });
  });

  it("answers malformed slugs without a query", async () => {
    const rpc = vi.fn();
    await expect(checkSlugAvailability(clientWithRpc(rpc), "a")).resolves.toMatchObject({
      status: "format",
      available: false,
    });
    await expect(checkSlugAvailability(clientWithRpc(rpc), "  ")).resolves.toMatchObject({
      status: "required",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reports a free slug as available", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "available", error: null });
    await expect(checkSlugAvailability(clientWithRpc(rpc), "fresh-name")).resolves.toMatchObject({
      available: true,
    });
  });
});
