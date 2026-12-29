/**
 * Roles (FR-BA-07) and their permissions (FR-BA-08): presenting a role's
 * permissions, and the schemas of a custom role (Task 11.8). Client-safe.
 * Permission keys are `{module}.{resource}.{action}` (§15.1).
 */
import { z } from "zod";

import { MODULE_KEYS, PERMISSION_ACTIONS, isModuleKey, moduleRegistry } from "@/modules/registry";
import { ROLE_TEMPLATES, type PermissionScope } from "@/modules/role-templates";

export const ROLE_NAME_MAX_LENGTH = 100;
export const ROLE_DESCRIPTION_MAX_LENGTH = 500;
/** Custom roles a business may have (create_role says so too). */
export const CUSTOM_ROLES_MAX = 30;

/** Every permission of the catalogue, in registry order. */
export const PERMISSION_CATALOGUE: readonly string[] = MODULE_KEYS.flatMap(
  (m) => moduleRegistry[m].permissions,
);

/**
 * Permissions that can be limited to the member's own records: those a system
 * role limits, as that is where the services enforce it.
 */
export const OWN_SCOPE_PERMISSIONS: ReadonlySet<string> = new Set(
  ROLE_TEMPLATES.flatMap((t) => t.grants.filter((g) => g.scope === "own").map((g) => g.permission)),
);

export interface RoleGrant {
  key: string;
  scope: PermissionScope;
}

const nameSchema = z
  .string({ error: "Give the role a name." })
  .trim()
  .min(1, { error: "Give the role a name." })
  .max(ROLE_NAME_MAX_LENGTH, { error: `Use up to ${ROLE_NAME_MAX_LENGTH} characters.` });
const descriptionSchema = z
  .string()
  .trim()
  .max(ROLE_DESCRIPTION_MAX_LENGTH, {
    error: `Use up to ${ROLE_DESCRIPTION_MAX_LENGTH} characters.`,
  })
  .transform((v) => v || null)
  .nullable();
const permissionsSchema = z
  .array(
    z.strictObject({
      key: z.string().refine((k) => PERMISSION_CATALOGUE.includes(k), {
        error: "Choose permissions from the list.",
      }),
      scope: z.enum(["all", "own"]).default("all"),
    }),
    { error: "Choose at least one permission." },
  )
  .min(1, { error: "Choose at least one permission." })
  .refine((grants) => new Set(grants.map((g) => g.key)).size === grants.length, {
    error: "Choose each permission once.",
  })
  .refine((grants) => grants.every((g) => g.scope === "all" || OWN_SCOPE_PERMISSIONS.has(g.key)), {
    error: "Only some permissions can be limited to their own records.",
  });

/** A new custom role. */
export const roleInputSchema = z.strictObject({
  name: nameSchema,
  description: descriptionSchema.optional(),
  permissions: permissionsSchema,
});
export type RoleInput = z.infer<typeof roleInputSchema>;

/** Changes to a custom role: any of its fields. */
export const roleChangesSchema = z
  .strictObject({
    name: nameSchema.optional(),
    description: descriptionSchema.optional(),
    permissions: permissionsSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    error: "Change the name, description or permissions.",
  });
export type RoleChanges = z.infer<typeof roleChangesSchema>;

export interface PermissionGroup {
  module: string;
  moduleName: string;
  resources: { resource: string; actions: string[] }[];
}

const ACTION_ORDER = new Map<string, number>(PERMISSION_ACTIONS.map((a, i) => [a, i]));
const MODULE_ORDER = new Map<string, number>(MODULE_KEYS.map((m, i) => [m, i]));

/** "inventory.stock_item" → "Stock item". */
export function resourceLabel(resource: string): string {
  const words = resource.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Permission keys grouped by module (registry order) and resource, actions in a fixed order. */
export function groupPermissions(keys: readonly string[]): PermissionGroup[] {
  const byModule = new Map<string, Map<string, Set<string>>>();
  for (const key of keys) {
    const [module, resource, action] = key.split(".");
    if (!module || !resource || !action) continue;
    const resources = byModule.get(module) ?? new Map<string, Set<string>>();
    resources.set(resource, (resources.get(resource) ?? new Set()).add(action));
    byModule.set(module, resources);
  }

  return [...byModule.entries()]
    .sort(([a], [b]) => (MODULE_ORDER.get(a) ?? 99) - (MODULE_ORDER.get(b) ?? 99))
    .map(([module, resources]) => ({
      module,
      moduleName: isModuleKey(module) ? moduleRegistry[module].name : module,
      resources: [...resources.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([resource, actions]) => ({
          resource,
          actions: [...actions].sort(
            (a, b) => (ACTION_ORDER.get(a) ?? 99) - (ACTION_ORDER.get(b) ?? 99),
          ),
        })),
    }));
}
