/**
 * Feature flag manager (FR-SA-12, §8.Q). Through admin_* functions: platform
 * admin + MFA re-checked; changes are Super Admin only and audited. The guard
 * reads flags per request, so changes apply at once.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import { FLAG_TYPES, type FlagRuleInput, type SaveFlagInput } from "../validations";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  fields: {
    feature_flags_key_format: {
      path: "key",
      message: "Use area.name: lowercase words joined by dots, e.g. appointments.waitlist.",
    },
    feature_flags_type_check: { path: "type", message: "Choose a flag type." },
    feature_flags_description_length: {
      path: "description",
      message: "Describe the flag (up to 500 characters).",
    },
  },
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message }),
    "23502": () =>
      new AppError("VALIDATION_FAILED", {
        message: "A new flag needs a description.",
        details: { issues: [{ path: "description", message: "Describe what the flag controls." }] },
      }),
  },
};
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const flagsSchema = z.array(
  z
    .object({
      key: z.string(),
      description: z.string(),
      type: z.enum(FLAG_TYPES),
      default_enabled: z.boolean(),
      module_key: z.string().nullable(),
      updated_at: z.string(),
      global: z.object({ enabled: z.boolean(), rollout_percent: z.number().nullable() }).nullable(),
      plans: z.array(
        z.object({ plan_key: z.string(), plan_name: z.string(), enabled: z.boolean() }),
      ),
      tenants: z.array(
        z.object({
          tenant_id: z.string(),
          slug: z.string(),
          display_name: z.string(),
          enabled: z.boolean(),
        }),
      ),
    })
    .transform((f) => ({
      key: f.key,
      description: f.description,
      type: f.type,
      defaultEnabled: f.default_enabled,
      moduleKey: f.module_key,
      updatedAt: f.updated_at,
      global: f.global && { enabled: f.global.enabled, rolloutPercent: f.global.rollout_percent },
      plans: f.plans.map((p) => ({
        planKey: p.plan_key,
        planName: p.plan_name,
        enabled: p.enabled,
      })),
      tenants: f.tenants.map((t) => ({
        tenantId: t.tenant_id,
        slug: t.slug,
        displayName: t.display_name,
        enabled: t.enabled,
      })),
    })),
);
export type AdminFlag = z.infer<typeof flagsSchema>[number];

const explainSchema = z
  .object({
    enabled: z.boolean(),
    decided_by: z.enum(["tenant", "plan", "global", "rollout", "outside_rollout", "default"]),
    bucket: z.number(),
    business: z.string(),
    plan_key: z.string().optional(),
    rollout_percent: z.number().nullable().optional(),
  })
  .transform((e) => ({
    enabled: e.enabled,
    decidedBy: e.decided_by,
    bucket: e.bucket,
    business: e.business,
    planKey: e.plan_key ?? null,
    rolloutPercent: e.rollout_percent ?? null,
  }));
export type FlagExplanation = z.infer<typeof explainSchema>;

export async function listFlags(client: Client): Promise<AdminFlag[]> {
  const { data, error } = await client.rpc("admin_list_flags");
  if (error) throw dbError(error);
  const parsed = flagsSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_list_flags returned an unexpected shape"),
    });
  }
  return parsed.data;
}

export async function saveFlag(client: Client, key: string, input: SaveFlagInput): Promise<void> {
  const flag: Record<string, unknown> = {};
  if (input.description !== undefined) flag.description = input.description;
  if (input.type !== undefined) flag.type = input.type;
  if (input.defaultEnabled !== undefined) flag.default_enabled = input.defaultEnabled;
  if (input.moduleKey !== undefined) flag.module_key = input.moduleKey;
  const { error } = await client.rpc("admin_save_flag", { p_key: key, p_flag: flag as Json });
  if (error) throw dbError(error);
}

export async function deleteFlag(client: Client, key: string, reason: string): Promise<void> {
  const { error } = await client.rpc("admin_delete_flag", { p_key: key, p_reason: reason });
  if (error) throw dbError(error);
}

export async function setFlagRule(client: Client, key: string, rule: FlagRuleInput): Promise<void> {
  const { error } = await client.rpc("admin_set_flag_rule", {
    p_key: key,
    p_scope: rule.scope,
    p_target: (rule.target ?? null) as string,
    p_enabled: rule.enabled as boolean,
    p_rollout_percent: rule.rolloutPercent ?? undefined,
    p_reason: rule.reason || undefined,
  });
  if (error) throw dbError(error);
}

/** Is the flag on for this business, and which rule decided? */
export async function explainFlag(
  client: Client,
  key: string,
  slug: string,
): Promise<FlagExplanation> {
  const { data, error } = await client.rpc("admin_explain_flag", { p_key: key, p_slug: slug });
  if (error) throw dbError(error);
  return explainSchema.parse(data);
}
