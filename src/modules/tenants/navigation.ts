/**
 * Workspace navigation (§3.3, §14: "the same evaluation drives navigation").
 * Pure and client-safe. A registry nav item shows when:
 *   - its module is available to the business (core / platform modules always;
 *     others when entitled AND turned on), and
 *   - the user holds the item's permission.
 * The pages check access again; hiding a link is convenience, not security.
 */
import { moduleRegistry, type ModuleKey } from "@/modules/registry";

import type { AccessSnapshot } from "./access";

export interface NavLink {
  label: string;
  href: string;
}

export interface NavSection {
  /** null for the first section (Dashboard). */
  module: ModuleKey | null;
  title: string | null;
  links: NavLink[];
}

type NavAccess = Pick<AccessSnapshot, "permissions" | "entitlements" | "enabledModules">;

function moduleAvailable(access: NavAccess, key: ModuleKey): boolean {
  const kind = moduleRegistry[key].kind;
  if (kind === "core" || kind === "platform") return true;
  return Boolean(access.entitlements[key]) && access.enabledModules.has(key);
}

export function buildNavigation(access: NavAccess): NavSection[] {
  const sections: NavSection[] = [
    { module: null, title: null, links: [{ label: "Dashboard", href: "/dashboard" }] },
  ];
  for (const definition of Object.values(moduleRegistry)) {
    if (!moduleAvailable(access, definition.key)) continue;
    const links = definition.nav
      .filter((item) => access.permissions.has(item.permission))
      .map(({ label, href }) => ({ label, href }));
    if (links.length > 0) {
      sections.push({ module: definition.key, title: definition.name, links });
    }
  }
  return sections;
}
