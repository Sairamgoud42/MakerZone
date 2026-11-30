/**
 * Tenant provisioning (§8.A): calls public.provision_tenant(), which creates
 * the business, owner membership, roles, trial and entitlements in one
 * transaction, and slug_availability() for the onboarding form.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import {
  slugSchema,
  SLUG_STATUSES,
  type ProvisionTenantInput,
  type SlugStatus,
} from "../validations";

type Client = SupabaseClient<Database>;

const SLUG_RULES = "Use 3–63 lowercase letters, digits or single hyphens. Some words are reserved.";

/** Constraint / SQLSTATE → field, for errors raised by provision_tenant(). */
const PROVISION_ERRORS: DatabaseErrorOptions = {
  fields: {
    tenants_slug_key: { path: "slug", message: "This address is already taken." },
    tenants_slug_valid: { path: "slug", message: SLUG_RULES },
    tenants_legal_name_length: { path: "legalName", message: "Use 1–200 characters." },
    tenants_display_name_length: { path: "displayName", message: "Use 1–100 characters." },
    tenants_business_type_check: { path: "businessType", message: "Choose a business type." },
    tenant_settings_timezone_valid: { path: "timezone", message: "Choose a valid time zone." },
    tenant_settings_currency_format: { path: "currency", message: "Use a 3-letter currency code." },
    tenant_branches_name_length: { path: "branchName", message: "Use 1–100 characters." },
  },
  codes: {
    MZ001: (e) =>
      new AppError("FORBIDDEN", {
        message:
          "You have reached the number of businesses you can create. Contact support for more.",
        details: { reason: "tenant_limit_reached" },
        cause: e,
      }),
    MZ002: (e) =>
      new AppError("VALIDATION_FAILED", {
        details: {
          issues: [{ path: "planKey", message: "This plan is not available for a free trial." }],
        },
        cause: e,
      }),
  },
};

export interface ProvisionedTenant {
  tenantId: string;
  slug: string;
}

export async function provisionTenant(
  client: Client,
  input: ProvisionTenantInput,
): Promise<ProvisionedTenant> {
  const { data, error } = await client.rpc("provision_tenant", {
    p_slug: input.slug,
    p_legal_name: input.legalName,
    p_display_name: input.displayName,
    p_business_type: input.businessType,
    p_plan_key: input.planKey,
    p_branch_name: input.branchName,
    p_timezone: input.timezone,
    p_currency: input.currency,
  });
  if (error) throw toAppErrorFromDatabase(error, PROVISION_ERRORS);
  return { tenantId: data, slug: input.slug };
}

export interface SlugAvailability {
  slug: string;
  status: SlugStatus;
  available: boolean;
}

export async function checkSlugAvailability(
  client: Client,
  slug: string,
): Promise<SlugAvailability> {
  // Normalise like the database; anything malformed is answered without a query.
  const parsed = slugSchema.safeParse(slug);
  const normalised = slug.trim().toLowerCase();
  if (!parsed.success) {
    return { slug: normalised, status: normalised ? "format" : "required", available: false };
  }

  const { data, error } = await client.rpc("slug_availability", { p_slug: parsed.data });
  if (error) throw toAppErrorFromDatabase(error);
  const status = (SLUG_STATUSES as readonly string[]).includes(data)
    ? (data as SlugStatus)
    : "format";
  return { slug: parsed.data, status, available: status === "available" };
}
