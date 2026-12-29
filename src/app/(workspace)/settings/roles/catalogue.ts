// The permissions a role editor offers (Task 11.8): those of the business's
// core and enabled modules, plus any the role already has, so saving it never
// drops one unseen.
import { isModuleKey, moduleRegistry } from "@/modules/registry";
import { PERMISSION_CATALOGUE, type RoleGrant } from "@/modules/tenants";
import type { RequestContext } from "@/modules/tenants/server";

export function editorCatalogue(ctx: RequestContext, role: readonly RoleGrant[] = []): string[] {
  const inRole = new Set(role.map((p) => p.key));
  return PERMISSION_CATALOGUE.filter((key) => {
    if (inRole.has(key)) return true;
    const moduleKey = key.split(".")[0] ?? "";
    if (!isModuleKey(moduleKey)) return false;
    const { kind } = moduleRegistry[moduleKey];
    return kind === "platform" || kind === "core" || ctx.enabledModules.has(moduleKey);
  });
}
