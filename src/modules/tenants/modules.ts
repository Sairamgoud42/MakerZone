/**
 * Module activation (FR-BA-09, §17): which product modules a business has and
 * which are on, and what switching one changes. Client-safe and pure.
 *
 * Dependencies come from the registry (the seeded defaults). The database
 * decides in the end: set_enabled_modules() adds the hard dependencies it
 * knows, so a Super Admin change to a dependency still holds.
 */
import { z } from "zod";

import {
  MODULE_KEYS,
  dependantModules,
  moduleRegistry,
  requiredModules,
  type ModuleKey,
  type Release,
} from "@/modules/registry";

import type { AccessSnapshot } from "./access";

/** One line per product module, for the setup wizard and the modules page. */
export const MODULE_BLURBS: Partial<Record<ModuleKey, string>> = {
  appointments: "Calendar, online booking, reminders and staff schedules.",
  crm: "Customer profiles, history, tags and follow-ups.",
  reporting: "Sales, bookings and staff reports.",
  salon: "Services, packages and memberships for salons and spas.",
  clinic: "Patients, doctors and consultations.",
  clinic_records: "Clinical notes and prescriptions.",
  inventory: "Products, stock and purchase orders.",
  ecommerce: "An online shop with orders and payments.",
  integrations: "API keys and connections to other apps.",
};

export type ModuleState = "on" | "off" | "not_in_plan";

export interface ModuleStatus {
  key: ModuleKey;
  name: string;
  release: Release;
  state: ModuleState;
  /** Product modules it needs (turned on with it). */
  requires: ModuleKey[];
  /** Modules that are on and need this one (it cannot be turned off before them). */
  neededBy: ModuleKey[];
}

type ModuleAccess = Pick<AccessSnapshot, "entitlements" | "enabledModules">;

const isProduct = (key: ModuleKey) => {
  const kind = moduleRegistry[key].kind;
  return kind === "sellable" || kind === "addon";
};

/** Every sellable and add-on module with its state, in registry order. */
export function moduleStatuses(access: ModuleAccess): ModuleStatus[] {
  return MODULE_KEYS.filter(isProduct).map((key) => {
    const entitled = Boolean(access.entitlements[key]);
    const on = entitled && access.enabledModules.has(key);
    return {
      key,
      name: moduleRegistry[key].name,
      release: moduleRegistry[key].release,
      state: on ? "on" : entitled ? "off" : "not_in_plan",
      requires: requiredModules(key).filter(isProduct),
      neededBy: on
        ? dependantModules(key).filter((k) => isProduct(k) && access.enabledModules.has(k))
        : [],
    };
  });
}

export type ToggleResult =
  | { ok: true; modules: ModuleKey[]; alsoOn: ModuleKey[] }
  | { ok: false; reason: "not_in_plan" | "needed_by"; modules: ModuleKey[] };

/**
 * The product modules to keep on after switching `key`. Turning on adds what it
 * needs (alsoOn); turning off is refused while an active module needs it.
 */
export function toggleModules(access: ModuleAccess, key: ModuleKey, on: boolean): ToggleResult {
  const enabled = MODULE_KEYS.filter(
    (k) => isProduct(k) && access.enabledModules.has(k) && access.entitlements[k],
  );
  if (on) {
    const wanted = [key, ...requiredModules(key).filter(isProduct)];
    const missing = wanted.filter((k) => !access.entitlements[k]);
    if (missing.length > 0) return { ok: false, reason: "not_in_plan", modules: missing };
    const alsoOn = wanted.filter((k) => k !== key && !enabled.includes(k));
    return {
      ok: true,
      modules: MODULE_KEYS.filter((k) => enabled.includes(k) || wanted.includes(k)),
      alsoOn,
    };
  }
  const neededBy = dependantModules(key).filter((k) => enabled.includes(k));
  if (neededBy.length > 0) return { ok: false, reason: "needed_by", modules: neededBy };
  return { ok: true, modules: enabled.filter((k) => k !== key), alsoOn: [] };
}

export const moduleToggleSchema = z.object({
  enabled: z.boolean({ error: "Send enabled: true or false." }),
});
export type ModuleToggleInput = z.infer<typeof moduleToggleSchema>;

/** "A", "A and B", "A, B and C". */
export function listNames(keys: readonly ModuleKey[]): string {
  const names = keys.map((k) => moduleRegistry[k].name);
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
