/**
 * Module catalogue for Super Admins (FR-SA-03). Through admin_* functions,
 * which re-check platform admin + MFA, audit every change and recompute the
 * affected businesses' entitlements.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type { DependencyType, UpdateModuleInput } from "../validations";

type Client = SupabaseClient<Database>;

const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: () => new AppError("NOT_FOUND", { message: "Module not found." }),
    MZ006: (e) =>
      new AppError("CONFLICT", {
        message: `This module is ${e.message}. Switch those off or remove the dependency first.`,
      }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: capitalise(e.message) + "." }),
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message }),
  },
};
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const dbError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const dependency = z.object({ key: z.string(), type: z.enum(["hard", "soft"]) });
const listSchema = z.array(
  z
    .object({
      key: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      kind: z.enum(["platform", "core", "sellable", "addon"]),
      release: z.string(),
      is_active: z.boolean(),
      is_core: z.boolean(),
      requires: z.array(dependency),
      required_by: z.array(dependency),
      plans: z.array(z.string()),
      tenants_entitled: z.number(),
      tenants_enabled: z.number(),
    })
    .transform((m) => ({
      key: m.key,
      name: m.name,
      description: m.description,
      kind: m.kind,
      release: m.release,
      isActive: m.is_active,
      isCore: m.is_core,
      requires: m.requires,
      requiredBy: m.required_by,
      plans: m.plans,
      tenantsEntitled: m.tenants_entitled,
      tenantsEnabled: m.tenants_enabled,
    })),
);
export type AdminModule = z.infer<typeof listSchema>[number];

const resultSchema = z.object({ businesses_recomputed: z.number() });

export async function listModules(client: Client): Promise<AdminModule[]> {
  const { data, error } = await client.rpc("admin_list_modules");
  if (error) throw dbError(error);
  const parsed = listSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_list_modules returned an unexpected shape"),
    });
  }
  return parsed.data;
}

/** Description and on/off. Returns how many businesses' entitlements were recomputed. */
export async function updateModule(
  client: Client,
  key: string,
  input: UpdateModuleInput,
): Promise<{ businessesRecomputed: number }> {
  const changes: Record<string, unknown> = {};
  if (input.description !== undefined) changes.description = input.description;
  if (input.isActive !== undefined) changes.is_active = input.isActive;
  const { data, error } = await client.rpc("admin_update_module", {
    p_key: key,
    p_changes: changes as Json,
  });
  if (error) throw dbError(error);
  return { businessesRecomputed: resultSchema.parse(data).businesses_recomputed };
}

/** Adds or changes a dependency (type), or removes it (null). */
export async function setModuleDependency(
  client: Client,
  key: string,
  requires: string,
  type: DependencyType | null,
): Promise<{ businessesRecomputed: number }> {
  const { data, error } = await client.rpc("admin_set_module_dependency", {
    p_key: key,
    p_requires: requires,
    p_type: type as string,
  });
  if (error) throw dbError(error);
  return { businessesRecomputed: resultSchema.parse(data).businesses_recomputed };
}
