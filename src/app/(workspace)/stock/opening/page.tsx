import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { getBusinessCurrency } from "@/modules/core/server";
import { listStockItems, listWarehouses } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { currencySymbol } from "../../services/_lib/page-data";
import { canAtBranch, inventoryUnavailable } from "../_lib/access";
import { OpeningStockForm } from "./opening-stock-form";

export const metadata: Metadata = { title: "Opening stock" };

async function OpeningStock() {
  const ctx = await requireWorkspacePage("/stock/opening");
  const unavailable = inventoryUnavailable(ctx, "inventory.stock.create");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const [warehouses, { items, counted }, currency] = await Promise.all([
    listWarehouses(ctx.client, ctx.tenant.id),
    listStockItems(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const mine = warehouses.filter((w) => canAtBranch(ctx, "inventory.stock.create", w.branchId));
  if (mine.length === 0) {
    return (
      <EmptyState
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/warehouses">Warehouses</Link>
          </Button>
        }
      >
        There is no warehouse at your branches to count stock in yet.
      </EmptyState>
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/products">Products</Link>
          </Button>
        }
      >
        Add your products to the catalogue first; then count how many of each you have.
      </EmptyState>
    );
  }
  const severalBranches = new Set(mine.map((w) => w.branchId)).size > 1;
  return (
    <OpeningStockForm
      warehouses={mine.map((w) => ({
        id: w.id,
        label: severalBranches && w.branchName ? `${w.branchName} › ${w.name}` : w.name,
      }))}
      items={items.map((i) => ({
        variantId: i.variantId,
        label: i.variantLabel ? `${i.productName} · ${i.variantLabel}` : i.productName,
        detail: [i.sku, i.brand, i.unit].filter(Boolean).join(" · "),
        barcode: i.barcode,
        unit: i.unit,
        purchasePrice: i.purchasePrice,
      }))}
      counted={counted}
      currencySymbol={currencySymbol(currency)}
    />
  );
}

export default function OpeningStockPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Opening stock"
        description="Count what a warehouse holds when you start using Inventory. Each item is counted once per warehouse."
        breadcrumbs={[{ label: "Stock", href: "/stock" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <OpeningStock />
      </Suspense>
    </PageContainer>
  );
}
