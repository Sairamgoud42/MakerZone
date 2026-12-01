/**
 * Business profile (FR-BA-02) and business settings (FR-BA-11). Reads through
 * RLS (members of the business); writes through update_tenant_profile and
 * update_tenant_settings, which check business_admin.settings.update and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  AddressField,
  BusinessProfileInput,
  BusinessSettingsInput,
} from "../business-settings";
import type { BusinessType } from "../validations";

type Client = SupabaseClient<Database>;

export interface BusinessSettings {
  profile: {
    slug: string;
    legalName: string;
    displayName: string;
    businessType: BusinessType;
    pan: string | null;
    email: string | null;
    phone: string | null;
    address: Partial<Record<AddressField, string>>;
  };
  settings: {
    timezone: string;
    currency: string;
    locale: string;
    dateFormat: string;
    firstDayOfWeek: number;
    fyStartMonth: number;
    taxMode: "exclusive" | "inclusive";
    invoicePrefix: string | null;
    invoiceResetYearly: boolean;
    slotIntervalMinutes: number | null;
    minNoticeMinutes: number | null;
    maxAdvanceDays: number | null;
    cancellationNoticeHours: number | null;
  };
}

const issue = (path: string, message: string) => ({ path, message });

const ERRORS: DatabaseErrorOptions = {
  fields: {
    tenants_legal_name_length: issue("legalName", "Use 1–200 characters."),
    tenants_display_name_length: issue("displayName", "Use 1–100 characters."),
    tenants_business_type_check: issue("businessType", "Choose a business type."),
    tenants_pan_format: issue("pan", "Enter a valid 10-character PAN."),
    tenants_email_format: issue("email", "Enter a valid email address."),
    tenants_phone_format: issue("phone", "Enter a valid phone number."),
    tenants_address_shape: issue("address", "Check the address."),
    tenant_settings_timezone_valid: issue("timezone", "Choose a valid time zone."),
    tenant_settings_currency_format: issue("currency", "Use a 3-letter currency code."),
    tenant_settings_locale_format: issue("locale", "Choose a language."),
    tenant_settings_date_format_check: issue("dateFormat", "Choose a date format."),
    tenant_settings_first_day_of_week_range: issue("firstDayOfWeek", "Choose a day."),
    tenant_settings_fy_start_month_range: issue("fyStartMonth", "Choose a month."),
    tenant_settings_tax_mode_check: issue("taxMode", "Choose inclusive or exclusive."),
    tenant_settings_invoice_prefix_format: issue(
      "invoicePrefix",
      "Use up to 8 letters, digits, / or -.",
    ),
    tenant_settings_invoice_reset_yearly_boolean: issue("invoiceResetYearly", "Choose yes or no."),
    tenant_settings_booking_rules_range: issue(
      "slotIntervalMinutes",
      "Check the booking rules: one of them is out of range.",
    ),
  },
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message, cause: e }),
    "23502": (e) =>
      new AppError("VALIDATION_FAILED", {
        message: "A required field is missing.",
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const settingsError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
function defined(map: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined));
}

const asNumber = (value: unknown) => (typeof value === "number" ? value : null);

export async function getBusinessSettings(
  client: Client,
  tenantId: string,
): Promise<BusinessSettings> {
  const [tenant, settings] = await Promise.all([
    client
      .from("tenants")
      .select("slug, legal_name, display_name, business_type, pan, email, phone, address")
      .eq("id", tenantId)
      .maybeSingle(),
    client
      .from("tenant_settings")
      .select(
        "timezone, currency, locale, date_format, first_day_of_week, fy_start_month, tax_mode, invoice_settings, booking_settings",
      )
      .eq("tenant_id", tenantId)
      .maybeSingle(),
  ]);
  if (tenant.error) throw settingsError(tenant.error);
  if (settings.error) throw settingsError(settings.error);
  if (!tenant.data || !settings.data) {
    throw new AppError("NOT_FOUND", { message: "Business not found." });
  }

  const t = tenant.data;
  const s = settings.data;
  const invoice = (s.invoice_settings ?? {}) as Record<string, unknown>;
  const booking = (s.booking_settings ?? {}) as Record<string, unknown>;
  return {
    profile: {
      slug: t.slug,
      legalName: t.legal_name,
      displayName: t.display_name,
      businessType: t.business_type as BusinessType,
      pan: t.pan,
      email: t.email,
      phone: t.phone,
      address: t.address as Partial<Record<AddressField, string>>,
    },
    settings: {
      timezone: s.timezone,
      currency: s.currency,
      locale: s.locale,
      dateFormat: s.date_format,
      firstDayOfWeek: s.first_day_of_week,
      fyStartMonth: s.fy_start_month,
      taxMode: s.tax_mode === "inclusive" ? "inclusive" : "exclusive",
      invoicePrefix: typeof invoice.prefix === "string" ? invoice.prefix : null,
      invoiceResetYearly: invoice.reset_yearly === true,
      slotIntervalMinutes: asNumber(booking.slot_interval_minutes),
      minNoticeMinutes: asNumber(booking.min_notice_minutes),
      maxAdvanceDays: asNumber(booking.max_advance_days),
      cancellationNoticeHours: asNumber(booking.cancellation_notice_hours),
    },
  };
}

export async function updateBusinessProfile(
  client: Client,
  tenantId: string,
  input: BusinessProfileInput,
): Promise<void> {
  const { error } = await client.rpc("update_tenant_profile", {
    p_tenant_id: tenantId,
    p_changes: defined({
      legal_name: input.legalName,
      display_name: input.displayName,
      business_type: input.businessType,
      pan: input.pan,
      email: input.email,
      phone: input.phone,
      address: input.address,
    }) as Json,
  });
  if (error) throw settingsError(error);
}

export async function updateBusinessSettings(
  client: Client,
  tenantId: string,
  input: BusinessSettingsInput,
): Promise<void> {
  const invoice = defined({ prefix: input.invoicePrefix, reset_yearly: input.invoiceResetYearly });
  const booking = defined({
    slot_interval_minutes: input.slotIntervalMinutes,
    min_notice_minutes: input.minNoticeMinutes,
    max_advance_days: input.maxAdvanceDays,
    cancellation_notice_hours: input.cancellationNoticeHours,
  });
  const { error } = await client.rpc("update_tenant_settings", {
    p_tenant_id: tenantId,
    p_changes: defined({
      timezone: input.timezone,
      currency: input.currency,
      locale: input.locale,
      date_format: input.dateFormat,
      first_day_of_week: input.firstDayOfWeek,
      fy_start_month: input.fyStartMonth,
      tax_mode: input.taxMode,
      invoice_settings: Object.keys(invoice).length > 0 ? invoice : undefined,
      booking_settings: Object.keys(booking).length > 0 ? booking : undefined,
    }) as Json,
  });
  if (error) throw settingsError(error);
}
