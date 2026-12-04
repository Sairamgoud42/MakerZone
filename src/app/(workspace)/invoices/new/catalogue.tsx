"use client";

import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney, priceAtBranch, type CatalogueService } from "@/modules/core";

/**
 * The services offered at the branch, as tiles: tap to add, tap again for
 * one more. Search by name (Enter adds the first match) or pick a category.
 */
export function Catalogue({
  services,
  categories,
  branchId,
  currency,
  onAdd,
  onCustom,
}: {
  services: readonly CatalogueService[];
  categories: readonly { id: string; name: string }[];
  branchId: string;
  currency: string;
  onAdd: (service: CatalogueService) => void;
  onCustom: () => void;
}) {
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const offered = useMemo(
    () =>
      services.flatMap((s) => {
        const price = priceAtBranch(s, branchId);
        return price === null ? [] : [{ service: s, price }];
      }),
    [services, branchId],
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
              if (e.key === "Enter" && shown.length > 0) {
                e.preventDefault();
                onAdd(shown[0].service);
                setQuery("");
              }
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
              className="rounded-full border px-3 py-1 aria-pressed:bg-muted aria-pressed:font-medium"
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {offered.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No services are offered at this branch yet. Add custom items, or add services to the
          catalogue under Services.
        </p>
      ) : shown.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted-foreground">No services match.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {shown.map(({ service, price }) => (
            <li key={service.id}>
              <button
                type="button"
                onClick={() => onAdd(service)}
                className="flex h-full w-full flex-col items-start gap-1 rounded-lg border bg-card p-3 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span className="font-medium">{service.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {formatMoney(price, currency)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
