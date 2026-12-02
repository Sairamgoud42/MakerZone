import "server-only";

import { describeTaxRate } from "@/modules/core";
import { getBusinessCurrency, getTaxSettings, listTaxRates } from "@/modules/core/server";
import { listBranches, type RequestContext } from "@/modules/tenants/server";

import type { BranchOption } from "../service-form";

/** "₹" for INR, "AED" style codes where there is no symbol. */
export function currencySymbol(currency: string): string {
  return (
    new Intl.NumberFormat("en-IN", { style: "currency", currency })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? currency
  );
}

export interface CatalogAccess {
  /** Edit the whole entry: core.service.update (or create) with all branches. */
  full: boolean;
  /** Only availability / price at their own branches. */
  branchesOnly: boolean;
  canCreate: boolean;
  canDelete: boolean;
}

export function catalogAccess(ctx: RequestContext): CatalogAccess {
  const active = ctx.tenant.status === "active";
  const allBranches = ctx.membership.allBranches;
  const update = active && ctx.permissions.has("core.service.update");
  return {
    full: update && allBranches,
    branchesOnly: update && !allBranches,
    canCreate: active && allBranches && ctx.permissions.has("core.service.create"),
    canDelete: active && allBranches && ctx.permissions.has("core.service.delete"),
  };
}

/** Active tax rates (plus the service's current one, if deactivated) and the price default. */
export async function taxOptions(
  ctx: RequestContext,
  currentTaxRateId: string | null = null,
): Promise<{ taxRates: { id: string; label: string }[]; pricesIncludeTax: boolean }> {
  const [rates, settings] = await Promise.all([
    listTaxRates(ctx.client, ctx.tenant.id, { includeInactive: true }),
    getTaxSettings(ctx.client, ctx.tenant.id),
  ]);
  return {
    taxRates: rates
      .filter((r) => r.isActive || r.id === currentTaxRateId)
      .map((r) => ({
        id: r.id,
        label: `${r.name} (${describeTaxRate(r)})${r.isActive ? "" : " · inactive"}`,
      })),
    pricesIncludeTax: settings.taxMode === "inclusive",
  };
}

/**
 * Branches for the branch table: every active branch for full editors (none
 * when the business has one branch: nothing to choose), own branches for
 * branch-only editors.
 */
export async function branchOptions(
  ctx: RequestContext,
  access: CatalogAccess,
): Promise<{ branches: BranchOption[]; currency: string }> {
  const [branches, currency] = await Promise.all([
    listBranches(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const options = branches.map((b) => ({ id: b.id, name: b.name }));
  if (access.branchesOnly) {
    return {
      branches: options.filter((b) => ctx.membership.branchIds.includes(b.id)),
      currency,
    };
  }
  return { branches: options.length > 1 ? options : [], currency };
}
