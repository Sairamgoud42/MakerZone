import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessCurrency, listProductCategories } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { categoryOptions, currencySymbol, productAccess, taxOptions } from "../_lib/page-data";
import { ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Add a product" };

async function NewProduct() {
  const ctx = await requireWorkspacePage("/products/new");
  if (!productAccess(ctx).canCreate) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Only people who manage every branch can add products.
      </p>
    );
  }
  const [categories, tax, currency] = await Promise.all([
    listProductCategories(ctx.client, ctx.tenant.id),
    taxOptions(ctx),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  return (
    <Card>
      <CardContent className="pt-6">
        <ProductForm
          product={null}
          categories={categoryOptions(categories)}
          taxRates={tax.taxRates}
          pricesIncludeTax={tax.pricesIncludeTax}
          currencySymbol={currencySymbol(currency)}
        />
      </CardContent>
    </Card>
  );
}

export default function NewProductPage() {
  return (
    <PageContainer>
      <PageHeader title="Add a product" breadcrumbs={[{ label: "Products", href: "/products" }]} />
      <Suspense fallback={<CardSkeleton />}>
        <NewProduct />
      </Suspense>
    </PageContainer>
  );
}
