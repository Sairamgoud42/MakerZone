import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { listProductCategories, listProducts } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { productAccess } from "../_lib/page-data";
import { CategoryManager } from "./category-manager";

export const metadata: Metadata = { title: "Product categories" };

async function Categories() {
  const ctx = await requireWorkspacePage("/products/categories");
  if (!ctx.permissions.has("core.product.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the product catalogue.
      </p>
    );
  }
  const [categories, products] = await Promise.all([
    listProductCategories(ctx.client, ctx.tenant.id),
    listProducts(ctx.client, ctx.tenant.id),
  ]);
  const access = productAccess(ctx);
  return (
    <CategoryManager
      categories={categories.map((c) => ({
        ...c,
        productCount: products.filter((p) => p.categoryId === c.id).length,
      }))}
      canCreate={access.canCreate}
      canEdit={access.canEdit}
      canDelete={access.canDelete}
    />
  );
}

export default function ProductCategoriesPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Product categories"
        description="Group products into categories, and categories into subcategories."
        breadcrumbs={[{ label: "Products", href: "/products" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Categories />
      </Suspense>
    </PageContainer>
  );
}
