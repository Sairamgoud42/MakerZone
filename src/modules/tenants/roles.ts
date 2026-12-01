/**
 * Roles (FR-BA-07): presenting a role's permissions. Client-safe.
 * Permission keys are `{module}.{resource}.{action}` (§15.1).
 */
import { MODULE_KEYS, PERMISSION_ACTIONS, isModuleKey, moduleRegistry } from "@/modules/registry";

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
