import "server-only";

import type { RequestContext } from "@/modules/tenants/server";

export { currencySymbol, taxOptions } from "../../services/_lib/page-data";

export interface ProductAccess {
  /** Change products and variants: core.product.update with all branches. */
  canEdit: boolean;
  canCreate: boolean;
  canDelete: boolean;
}

/** The catalogue belongs to the whole business: changing it needs all branches. */
export function productAccess(ctx: RequestContext): ProductAccess {
  const ok = ctx.tenant.status === "active" && ctx.membership.allBranches;
  return {
    canEdit: ok && ctx.permissions.has("core.product.update"),
    canCreate: ok && ctx.permissions.has("core.product.create"),
    canDelete: ok && ctx.permissions.has("core.product.delete"),
  };
}

/** Categories as select options: subcategories after their category, indented. */
export function categoryOptions(
  categories: readonly { id: string; name: string; parentId: string | null }[],
): { value: string; label: string }[] {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  return [
    { value: "", label: "No category" },
    ...categories.map((c) => ({
      value: c.id,
      label: c.parentId ? `${names.get(c.parentId) ?? "…"} › ${c.name}` : c.name,
    })),
  ];
}
