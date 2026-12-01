/**
 * Business management for platform admins (FR-SA-02). Everything goes through
 * admin_* database functions, which check platform admin + MFA again; viewing
 * a business is audited there.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { ListTenantsQuery, TenantStatus } from "../validations";

type Client = SupabaseClient<Database>;

const ERRORS: DatabaseErrorOptions = {
  codes: {
    MZ008: (e) => new AppError("CONFLICT", { message: e.message.replace(/^the/, "The") + "." }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: e.message }),
    P0002: () => new AppError("NOT_FOUND", { message: "Business not found." }),
  },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", { cause: new Error(`${fn} returned an unexpected shape`) });
  }
  return parsed.data;
}

// ── List ────────────────────────────────────────────────────────────────────
const listSchema = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        slug: z.string(),
        display_name: z.string(),
        legal_name: z.string(),
        business_type: z.string(),
        status: z.string(),
        created_at: z.string(),
        owner_email: z.string().nullable(),
        plan_key: z.string().nullable(),
        subscription_status: z.string().nullable(),
        trial_ends_at: z.string().nullable(),
        member_count: z.number(),
      }),
    ),
    next_cursor: z.string().nullable(),
  })
  .transform((page) => ({
    data: page.data.map((t) => ({
      id: t.id,
      slug: t.slug,
      displayName: t.display_name,
      legalName: t.legal_name,
      businessType: t.business_type,
      status: t.status as TenantStatus,
      createdAt: t.created_at,
      ownerEmail: t.owner_email,
      planKey: t.plan_key,
      subscriptionStatus: t.subscription_status,
      trialEndsAt: t.trial_ends_at,
      memberCount: t.member_count,
    })),
    nextCursor: page.next_cursor,
  }));
export type TenantPage = z.infer<typeof listSchema>;
export type TenantListItem = TenantPage["data"][number];

export async function listTenants(client: Client, query: ListTenantsQuery): Promise<TenantPage> {
  const { data, error } = await client.rpc("admin_list_tenants", {
    p_search: query.search,
    p_status: query.status,
    p_limit: query.limit,
    p_cursor: query.cursor,
  });
  if (error) throw dbError(error);
  return parse(listSchema, data, "admin_list_tenants");
}

// ── Detail ──────────────────────────────────────────────────────────────────
const nullableString = z.string().nullable();
const detailSchema = z.object({
  tenant: z.object({
    id: z.string(),
    slug: z.string(),
    display_name: z.string(),
    legal_name: z.string(),
    business_type: z.string(),
    status: z.enum(["active", "suspended", "closed"]),
    status_changed_at: z.string(),
    pan: nullableString,
    email: nullableString,
    phone: nullableString,
    address: z.record(z.string(), z.unknown()),
    created_at: z.string(),
  }),
  owner: z
    .object({ id: z.string(), email: nullableString, last_sign_in_at: nullableString })
    .nullable(),
  settings: z.object({ timezone: z.string(), currency: z.string(), locale: z.string() }).nullable(),
  subscriptions: z.array(
    z.object({
      id: z.string(),
      plan_key: z.string(),
      plan_name: z.string(),
      status: z.string(),
      billing_cycle: z.string(),
      trial_ends_at: nullableString,
      current_period_end: z.string(),
      cancel_at_period_end: z.boolean(),
      created_at: z.string(),
    }),
  ),
  modules: z.array(
    z.object({
      module_key: z.string(),
      source: z.string(),
      enabled: z.boolean(),
      valid_until: nullableString,
    }),
  ),
  members: z.object({ active: z.number(), suspended: z.number(), pending_invitations: z.number() }),
  branches: z.object({ active: z.number(), total: z.number() }),
  domains: z.array(
    z.object({
      hostname: z.string(),
      type: z.string(),
      status: z.string(),
      is_primary: z.boolean(),
    }),
  ),
  usage: z.record(z.string(), z.number()),
  recent_activity: z.array(
    z.object({
      action: z.string(),
      actor_type: z.string(),
      actor_email: nullableString,
      occurred_at: z.string(),
    }),
  ),
});
export type TenantDetail = z.infer<typeof detailSchema>;

/** One business in detail. Audited as "tenant.viewed" by the database. */
export async function getTenant(client: Client, tenantId: string): Promise<TenantDetail> {
  const { data, error } = await client.rpc("admin_get_tenant", { p_tenant_id: tenantId });
  if (error) throw dbError(error);
  return parse(detailSchema, data, "admin_get_tenant");
}

// ── Status ──────────────────────────────────────────────────────────────────
/** Suspend, reactivate or close (Super Admin). Audited; the owner is emailed. */
export async function setTenantStatus(
  client: Client,
  tenantId: string,
  status: TenantStatus,
  reason: string,
): Promise<void> {
  const { error } = await client.rpc("admin_set_tenant_status", {
    p_tenant_id: tenantId,
    p_status: status,
    p_reason: reason,
  });
  if (error) throw dbError(error);
}
