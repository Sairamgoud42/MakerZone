import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { isAppError } from "@/lib/errors";
import {
  getBusinessCurrency,
  getProduct,
  listFiles,
  listProductCategories,
} from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { categoryOptions, currencySymbol, productAccess, taxOptions } from "../_lib/page-data";
import { ProductForm } from "../product-form";
import { DeleteProduct } from "./delete-product";
import { ProductImages } from "./product-images";
import { VariantList } from "./variant-list";

export const metadata: Metadata = { title: "Product" };

async function ProductDetails({ params, searchParams }: PageProps<"/products/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/products/${id}`);
  if (!ctx.permissions.has("core.product.view") || !z.uuid().safeParse(id).success) notFound();
  let product;
  try {
    product = await getProduct(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const access = productAccess(ctx);
  const [categories, tax, currency, pictures] = await Promise.all([
    listProductCategories(ctx.client, ctx.tenant.id),
    taxOptions(ctx, product.taxRateId),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    listFiles(ctx.client, ctx.tenant.id, { purpose: "product_image", entityId: product.id }),
  ]);
  const created = (await searchParams).created === "1";

  return (
    <>
      <PageHeader
        title={product.name}
        description={product.brand ?? undefined}
        breadcrumbs={[{ label: "Products", href: "/products" }]}
        actions={access.canDelete && <DeleteProduct id={product.id} name={product.name} />}
      />
      {created && (
        <p role="status" className="text-sm text-success">
          Product added.
        </p>
      )}
      {!access.canEdit && ctx.permissions.has("core.product.update") && (
        <p className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
          The catalogue is the whole business&apos;s: only people who manage every branch can change
          it.
        </p>
      )}
      <SectionCard title="Details">
        <ProductForm
          product={product}
          categories={categoryOptions(categories)}
          taxRates={tax.taxRates}
          pricesIncludeTax={tax.pricesIncludeTax}
          currencySymbol={currencySymbol(currency)}
          readOnly={!access.canEdit}
        />
      </SectionCard>
      <SectionCard
        title="Variants"
        description="Each size or colour has its own SKU, barcode, prices and reorder level."
      >
        <VariantList
          productId={product.id}
          variants={product.variants}
          currency={currency}
          currencySymbol={currencySymbol(currency)}
          canEdit={access.canEdit}
        />
      </SectionCard>
      <SectionCard title="Pictures">
        <ProductImages
          tenantId={ctx.tenant.id}
          productId={product.id}
          initial={pictures}
          canUpload={access.canEdit}
        />
      </SectionCard>
    </>
  );
}

export default function ProductPage(props: PageProps<"/products/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <ProductDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
