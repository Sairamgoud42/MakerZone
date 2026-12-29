"use client";

import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  formatMoney,
  packageUnits,
  priceAtBranch,
  type CatalogueMembership,
  type CataloguePackage,
  type CatalogueService,
} from "@/modules/core";

const TILE =
  "flex h-full w-full flex-col items-start gap-1 rounded-lg border bg-card p-3 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/** "Facial, Haircut, 2 × Manicure" */
function contents(pkg: CataloguePackage, services: ReadonlyMap<string, CatalogueService>): string {
  return pkg.items
    .map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${services.get(i.serviceId)?.name ?? ""}`)
    .join(", ");
}

/**
 * The services offered at the branch, as tiles: tap to add, tap again for
 * one more. Search by name (Enter adds the first match) or pick a category.
 * Packages the branch can sell come first, memberships last.
 */
export function Catalogue({
  services,
  packages,
  memberships,
  categories,
  branchId,
  currency,
  onAdd,
  onAddPackage,
  onAddMembership,
  onCustom,
}: {
  services: ReadonlyMap<string, CatalogueService>;
  packages: readonly CataloguePackage[];
  memberships: readonly CatalogueMembership[];
  categories: readonly { id: string; name: string }[];
  branchId: string;
  currency: string;
  onAdd: (service: CatalogueService) => void;
  onAddPackage: (pkg: CataloguePackage) => void;
  onAddMembership: (membership: CatalogueMembership) => void;
  onCustom: () => void;
}) {
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const offered = useMemo(
    () =>
      [...services.values()].flatMap((s) => {
        const price = priceAtBranch(s, branchId);
        return price === null ? [] : [{ service: s, price }];
      }),
    [services, branchId],
  );
  const sellable = useMemo(
    () => packages.filter((p) => packageUnits(p, services, branchId) !== null),
    [packages, services, branchId],
  );
  const usedCategories = categories.filter((c) =>
    offered.some((o) => o.service.categoryId === c.id),
  );
  const term = query.trim().toLowerCase();
  const shown = offered.filter(
    (o) =>
      (!term || o.service.name.toLowerCase().includes(term)) &&
      (term || !categoryId || o.service.categoryId === categoryId),
  );
  const shownPackages = sellable.filter((p) =>
    term ? p.name.toLowerCase().includes(term) : !categoryId,
  );
  const shownMemberships = memberships.filter((m) =>
    term ? m.name.toLowerCase().includes(term) : !categoryId,
  );
  const matches = shown.length + shownPackages.length + shownMemberships.length;

  return (
    <section aria-label="Services" className="flex min-w-0 flex-col gap-3">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            autoFocus
            aria-label="Search services"
            placeholder="Search services"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || matches === 0) return;
              e.preventDefault();
              if (shown.length > 0) onAdd(shown[0].service);
              else if (shownPackages.length > 0) onAddPackage(shownPackages[0]);
              else onAddMembership(shownMemberships[0]);
              setQuery("");
            }}
            className="h-9 pl-8"
          />
        </div>
        <Button type="button" variant="outline" onClick={onCustom}>
          <Plus aria-hidden />
          Custom item
        </Button>
      </div>

      {usedCategories.length > 0 && !term && (
        <div role="group" aria-label="Categories" className="flex flex-wrap gap-2 text-sm">
          {[{ id: null, name: "All" }, ...usedCategories].map((c) => (
            <button
              key={c.id ?? "all"}
              type="button"
              aria-pressed={categoryId === c.id}
              onClick={() => setCategoryId(c.id)}
              className="rounded-full border bg-card px-3 py-1 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-muted aria-pressed:font-medium"
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {shownPackages.length > 0 && (
        <ul aria-label="Packages" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {shownPackages.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onAddPackage(p)} className={TILE}>
                <span className="font-medium">{p.name}</span>
                <span className="text-xs text-muted-foreground">{contents(p, services)}</span>
                <span className="text-muted-foreground tabular-nums">
                  {formatMoney(p.price, currency)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {offered.length === 0 ? (
        <EmptyState>
          No services are offered at this branch yet. Add custom items, or add services to the
          catalogue under Services.
        </EmptyState>
      ) : shown.length === 0 ? (
        matches === 0 && (
          <p className="p-4 text-center text-sm text-muted-foreground">No services match.</p>
        )
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {shown.map(({ service, price }) => (
            <li key={service.id}>
              <button type="button" onClick={() => onAdd(service)} className={TILE}>
                <span className="font-medium">{service.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {formatMoney(price, currency)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {shownMemberships.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Sell a membership</h2>
          <ul
            aria-label="Memberships"
            className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
          >
            {shownMemberships.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => onAddMembership(m)} className={TILE}>
                  <span className="font-medium">{m.name}</span>
                  <span className="text-xs text-muted-foreground">{m.summary}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {formatMoney(m.price, currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
