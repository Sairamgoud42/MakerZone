/**
 * Entitlement & usage viewer and per-business limit overrides (Task 4.7).
 * Through admin_* functions: platform admin + MFA re-checked; overrides are
 * Super Admin only, need a reason, are audited and recompute entitlements.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { LimitOverrideInput } from "../validations";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  fields: {
    tenant_limit_overrides_soft_le_hard: {
      path: "soft",
      message: "The warning level cannot be above the hard limit.",
    },
  },
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
  },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const pair = z.object({ soft: z.number().nullable(), hard: z.number().nullable() });

const entitlementsSchema = z
  .object({
    modules: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        kind: z.string(),
        source: z.enum(["core", "plan", "addon", "dependency"]),
        valid_until: z.string().nullable(),
        features: z.record(z.string(), z.unknown()),
        enabled: z.boolean(),
      }),
    ),
    limits: z.array(
      z.object({
        metric: z.string(),
        name: z.string(),
        type: z.enum(["gauge", "period"]),
        unit: z.enum(["count", "bytes", "inr"]),
        module: z.string(),
        used: z.number(),
        plan: pair.nullable(),
        override: pair
          .extend({
            reason: z.string(),
            expires_at: z.string().nullable(),
            active: z.boolean(),
            created_by_email: z.string().nullable(),
          })
          .nullable(),
        effective: pair.nullable(),
      }),
    ),
  })
  .transform((d) => ({
    modules: d.modules.map((m) => ({
      key: m.key,
      name: m.name,
      kind: m.kind,
      source: m.source,
      validUntil: m.valid_until,
      features: m.features,
      enabled: m.enabled,
    })),
    limits: d.limits.map((l) => ({
      metric: l.metric,
      name: l.name,
      type: l.type,
      unit: l.unit,
      module: l.module,
      used: l.used,
      plan: l.plan,
      override: l.override && {
        soft: l.override.soft,
        hard: l.override.hard,
        reason: l.override.reason,
        expiresAt: l.override.expires_at,
        active: l.override.active,
        createdByEmail: l.override.created_by_email,
      },
      effective: l.effective,
    })),
  }));
export type AdminEntitlements = z.infer<typeof entitlementsSchema>;
export type AdminLimit = AdminEntitlements["limits"][number];

const alertsSchema = z.array(
  z
    .object({
      tenant_id: z.string(),
      slug: z.string(),
      display_name: z.string(),
      metric: z.string(),
      metric_name: z.string(),
      unit: z.string(),
      used: z.number(),
      soft: z.number().nullable(),
      hard: z.number().nullable(),
      level: z.enum(["warning", "at_limit"]),
      ratio: z.number().nullable(),
    })
    .transform((a) => ({
      tenantId: a.tenant_id,
      slug: a.slug,
      displayName: a.display_name,
      metric: a.metric,
      metricName: a.metric_name,
      unit: a.unit,
      used: a.used,
      soft: a.soft,
      hard: a.hard,
      level: a.level,
    })),
);
export type UsageAlert = z.infer<typeof alertsSchema>[number];

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", { cause: new Error(`${fn} returned an unexpected shape`) });
  }
  return parsed.data;
}

export async function getEntitlements(
  client: Client,
  tenantId: string,
): Promise<AdminEntitlements> {
  const { data, error } = await client.rpc("admin_get_entitlements", { p_tenant_id: tenantId });
  if (error) throw dbError(error);
  return parse(entitlementsSchema, data, "admin_get_entitlements");
}

export async function setLimitOverride(
  client: Client,
  tenantId: string,
  metric: string,
  input: LimitOverrideInput,
): Promise<void> {
  const { error } = await client.rpc("admin_set_limit_override", {
    p_tenant_id: tenantId,
    p_metric: metric,
    p_soft: input.soft as number,
    p_hard: input.hard as number,
    p_reason: input.reason,
    p_expires_at: input.expiresAt ?? undefined,
  });
  if (error) throw dbError(error);
}

export async function removeLimitOverride(
  client: Client,
  tenantId: string,
  metric: string,
  reason: string,
): Promise<void> {
  const { error } = await client.rpc("admin_remove_limit_override", {
    p_tenant_id: tenantId,
    p_metric: metric,
    p_reason: reason,
  });
  if (error) throw dbError(error);
}

export async function listUsageAlerts(client: Client, limit = 50): Promise<UsageAlert[]> {
  const { data, error } = await client.rpc("admin_usage_alerts", { p_limit: limit });
  if (error) throw dbError(error);
  return parse(alertsSchema, data, "admin_usage_alerts");
}
