import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  getBusinessSettings,
  updateBusinessProfile,
  updateBusinessSettings,
} from "./business-settings";

const tenantRow = {
  slug: "glow",
  legal_name: "Glow Pvt Ltd",
  display_name: "Glow",
  business_type: "salon",
  pan: null,
  email: "hello@glow.in",
  phone: null,
  address: { city: "Bengaluru" },
};
const settingsRow = {
  timezone: "Asia/Kolkata",
  currency: "INR",
  locale: "en-IN",
  date_format: "DD/MM/YYYY",
  first_day_of_week: 1,
  fy_start_month: 4,
  tax_mode: "exclusive",
  invoice_settings: { prefix: "GLW", reset_yearly: true },
  booking_settings: { slot_interval_minutes: 15 },
};

function client(rpcResult: { data: unknown; error: unknown } = { data: null, error: null }) {
  const rows = [tenantRow, settingsRow];
  const from = vi.fn(() => {
    const row = rows.shift();
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
    };
  });
  const rpc = vi.fn().mockResolvedValue(rpcResult);
  return { rpc, client: { rpc, from } as unknown as SupabaseClient<Database> };
}

async function caught(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("getBusinessSettings", () => {
  it("returns the profile and settings in camelCase", async () => {
    const result = await getBusinessSettings(client().client, "t-1");
    expect(result.profile).toMatchObject({
      slug: "glow",
      displayName: "Glow",
      address: { city: "Bengaluru" },
    });
    expect(result.settings).toMatchObject({
      fyStartMonth: 4,
      invoicePrefix: "GLW",
      invoiceResetYearly: true,
      slotIntervalMinutes: 15,
      maxAdvanceDays: null,
    });
  });
});

describe("updateBusinessProfile", () => {
  it("sends only the given fields, keeping nulls", async () => {
    const c = client();
    await updateBusinessProfile(c.client, "t-1", { displayName: "Glow", pan: null });
    expect(c.rpc).toHaveBeenCalledWith("update_tenant_profile", {
      p_tenant_id: "t-1",
      p_changes: { display_name: "Glow", pan: null },
    });
  });

  it("maps a failed check to its field", async () => {
    const c = client({
      data: null,
      error: {
        code: "23514",
        message: 'new row for relation "tenants" violates check constraint "tenants_pan_format"',
      },
    });
    const error = await caught(updateBusinessProfile(c.client, "t-1", { pan: "X" }));
    expect(isAppError(error) && error.details).toMatchObject({ issues: [{ path: "pan" }] });
  });
});

describe("updateBusinessSettings", () => {
  it("groups invoice and booking fields and leaves out empty groups", async () => {
    const c = client();
    await updateBusinessSettings(c.client, "t-1", {
      fyStartMonth: 4,
      invoiceResetYearly: false,
    });
    expect(c.rpc).toHaveBeenCalledWith("update_tenant_settings", {
      p_tenant_id: "t-1",
      p_changes: { fy_start_month: 4, invoice_settings: { reset_yearly: false } },
    });
  });

  it("reports a business that is not active", async () => {
    const c = client({ data: null, error: { code: "MZ005", message: "not active" } });
    const error = await caught(updateBusinessSettings(c.client, "t-1", { locale: "en-GB" }));
    expect(isAppError(error) && error.code).toBe("FORBIDDEN");
  });
});
