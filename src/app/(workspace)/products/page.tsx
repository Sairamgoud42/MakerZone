import { Package, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { Button } from "@/components/ui/button";
import { formatMoney, listProductsQuerySchema, priceRange } from "@/modules/core";
import {
  getBusinessCurrency,
  listProductCategories,
  listProducts,
  type Product,
} from "@/modules/core/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { categoryOptions, productAccess } from "./_lib/page-data";

export const metadata: Metadata = { title: "Products" };

function ProductRow({ product, currency }: { product: Product; currency: string }) {
  const count = product.variants.length;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-40 flex-col">
        <Link href={`/products/${product.id}`} className="font-medium hover:underline">
          {product.name}
        </Link>
        <span className="truncate text-sm text-muted-foreground">
          {[product.brand, count === 1 ? product.variants[0]?.sku : `${count} variants`]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <span className="text-right text-sm font-medium tabular-nums">
        {priceRange(
          product.variants.map((v) => v.sellingPrice),
          (amount) => formatMoney(amount, currency),
        )}
      </span>
    </li>
  );
}

/** Categories, and adding a product. */
async function ProductActions() {
  const ctx = await requireWorkspacePage("/products");
  if (!ctx.permissions.has("core.product.view")) return null;
  return (
    <>
      <Button asChild size="sm" variant="outline">
        <Link href="/products/categories">Categories</Link>
      </Button>
      {productAccess(ctx).canCreate && (
        <Button asChild size="sm">
          <Link href="/products/new">
            <Plus aria-hidden />
            Add product
          </Link>
        </Button>
      )}
    </>
  );
}

async function Products({
  searchParams,
}: {
  searchParams: PageProps<"/products">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/products");
  if (!ctx.permissions.has("core.product.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the product catalogue.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listProductsQuerySchema.safeParse({
    q: typeof params.q === "string" ? params.q : undefined,
    categoryId:
      typeof params.categoryId === "string" && params.categoryId ? params.categoryId : undefined,
  });
  const query = parsed.success ? parsed.data : {};
  const [products, categories, currency] = await Promise.all([
    listProducts(ctx.client, ctx.tenant.id, query),
    listProductCategories(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const access = productAccess(ctx);
  const labels = new Map(categoryOptions(categories).map((o) => [o.value, o.label]));

  // Grouped by category (subcategories under their own heading), in catalogue order.
  const groups = [
    ...categories.map((c) => ({
      key: c.id,
      title: labels.get(c.id) ?? c.name,
      products: products.filter((p) => p.categoryId === c.id),
    })),
    { key: "none", title: "Other products", products: products.filter((p) => !p.categoryId) },
  ].filter((g) => g.products.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {params.deleted === "1" && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">
          Product removed from the catalogue.
        </p>
      )}
      <form action="/products" role="search" className="flex w-full max-w-2xl flex-wrap gap-2">
        <div className="min-w-48 flex-1">
          <SearchInput
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Name, brand, SKU or barcode"
            aria-label="Find a product"
          />
        </div>
        {categories.length > 0 && (
          <select
            name="categoryId"
            defaultValue={query.categoryId ?? ""}
            aria-label="Category"
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">All categories</option>
            {categoryOptions(categories)
              .slice(1)
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
          </select>
        )}
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {groups.length === 0 ? (
        <EmptyState icon={Package}>
          {query.q || query.categoryId
            ? "No product matches."
            : access.canCreate
              ? "No products yet. Add what you sell, with its price, SKU and barcode."
              : "No products in the catalogue yet."}
        </EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">{group.title}</h2>
            <ul className="flex flex-col divide-y rounded-xl border bg-card">
              {group.products.map((p) => (
                <ProductRow key={p.id} product={p} currency={currency} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

export default function ProductsPage(props: PageProps<"/products">) {
  return (
    <PageContainer>
      <PageHeader
        title="Products"
        actions={
          <Suspense>
            <ProductActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Products searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
