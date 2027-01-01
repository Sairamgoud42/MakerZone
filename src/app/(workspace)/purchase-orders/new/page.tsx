import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { inventoryUnavailable } from "../../stock/_lib/access";
import { orderFormOptions } from "../_lib/form-options";
import { PurchaseOrderForm } from "../purchase-order-form";

export const metadata: Metadata = { title: "New purchase order" };

async function NewOrder({
  searchParams,
}: {
  searchParams: PageProps<"/purchase-orders/new">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/purchase-orders/new");
  const unavailable = inventoryUnavailable(ctx, "inventory.purchase_order.create");
  if (unavailable || ctx.tenant.status !== "active") {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable ?? "You can't order stock for this business."}
      </p>
    );
  }
  const options = await orderFormOptions(ctx, "inventory.purchase_order.create");
  const missing =
    options.warehouses.length === 0
      ? {
          text: "There is no warehouse at your branches to order stock into yet.",
          href: "/warehouses",
          label: "Warehouses",
        }
      : options.suppliers.length === 0
        ? {
            text: "Add a supplier first; then order from them.",
            href: "/suppliers/new",
            label: "Add supplier",
          }
        : options.items.length === 0
          ? {
              text: "Add your products to the catalogue first; then order them.",
              href: "/products",
              label: "Products",
            }
          : null;
  if (missing) {
    return (
      <EmptyState
        action={
          <Button asChild size="sm" variant="outline">
            <Link href={missing.href}>{missing.label}</Link>
          </Button>
        }
      >
        {missing.text}
      </EmptyState>
    );
  }
  const wanted = (await searchParams).supplierId;
  const supplierId =
    typeof wanted === "string" && options.suppliers.some((s) => s.id === wanted) ? wanted : "";
  return (
    <PurchaseOrderForm
      options={options}
      initial={{
        supplierId,
        warehouseId: options.warehouses[0]?.id ?? "",
        orderDate: options.today,
        expectedDate: "",
        notes: "",
        lines: [],
      }}
    />
  );
}

export default function NewPurchaseOrderPage(props: PageProps<"/purchase-orders/new">) {
  return (
    <PageContainer>
      <PageHeader
        title="New purchase order"
        description="Saved as a draft with the branch's next number. Approve it to order; receive the goods against it later."
        breadcrumbs={[{ label: "Purchase orders", href: "/purchase-orders" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewOrder searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
