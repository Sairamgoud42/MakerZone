import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { isAppError } from "@/lib/errors";
import { todayIn } from "@/modules/appointments";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { getBusinessCurrency } from "@/modules/core/server";
import { PURCHASE_ORDER_STATUS_LABELS, remainingQuantity } from "@/modules/inventory";
import {
  getPurchaseOrder,
  listOrderableItems,
  listSupplierOptions,
  listWarehouses,
} from "@/modules/inventory/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { currencySymbol } from "../../services/_lib/page-data";
import { canAtBranch, inventoryUnavailable } from "../../stock/_lib/access";
import { GoodsReceiptForm } from "../goods-receipt-form";

export const metadata: Metadata = { title: "Receive goods" };

const Notice = ({ children, href, label }: { children: string; href: string; label: string }) => (
  <EmptyState
    action={
      <Button asChild size="sm" variant="outline">
        <Link href={href}>{label}</Link>
      </Button>
    }
  >
    {children}
  </EmptyState>
);

async function AgainstOrder({ orderId }: { orderId: string }) {
  const ctx = await requireWorkspacePage("/goods-receipts/new");
  let order;
  try {
    order = await getPurchaseOrder(ctx.client, ctx.tenant.id, orderId);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") {
      return (
        <Notice href="/purchase-orders" label="Purchase orders">
          That purchase order isn&apos;t there, or isn&apos;t one of your branches&apos;.
        </Notice>
      );
    }
    throw error;
  }
  const back = { href: `/purchase-orders/${order.id}`, label: order.poNumber };
  if (order.status !== "approved" && order.status !== "partially_received") {
    return (
      <Notice {...back}>
        {order.status === "draft"
          ? `${order.poNumber} is a draft: approve it before receiving goods against it.`
          : `${order.poNumber} is ${PURCHASE_ORDER_STATUS_LABELS[order.status].toLowerCase()}: nothing more to receive.`}
      </Notice>
    );
  }
  if (!canAtBranch(ctx, "inventory.stock.create", order.branchId)) {
    return <Notice {...back}>You can&apos;t receive goods at this order&apos;s branch.</Notice>;
  }
  const [currency, timeZone] = await Promise.all([
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const open = order.lines.filter((l) => remainingQuantity(l) > 0);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        For{" "}
        <Link href={back.href} className="font-medium text-foreground hover:underline">
          {order.poNumber}
        </Link>{" "}
        from {order.supplierName ?? "the supplier"}, into{" "}
        {[order.branchName, order.warehouseName].filter(Boolean).join(" › ")}.
      </p>
      <GoodsReceiptForm
        source={{ kind: "order", purchaseOrderId: order.id }}
        items={open.map((l) => ({
          variantId: l.variantId,
          label: l.label,
          detail: [l.sku, l.unit].filter(Boolean).join(" · "),
          barcode: null,
          unit: l.unit ?? "",
          defaultCost: l.unitCost,
          remaining: remainingQuantity(l),
        }))}
        initialLines={open.map((l) => ({
          variantId: l.variantId,
          quantity: String(remainingQuantity(l)),
          unitCost: "",
        }))}
        today={todayIn(timeZone)}
        currency={currency}
        currencySymbol={currencySymbol(currency)}
      />
    </div>
  );
}

async function Direct() {
  const ctx = await requireWorkspacePage("/goods-receipts/new");
  const [suppliers, warehouses, items, currency, timeZone] = await Promise.all([
    listSupplierOptions(ctx.client, ctx.tenant.id),
    listWarehouses(ctx.client, ctx.tenant.id),
    listOrderableItems(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const mine = warehouses.filter((w) => canAtBranch(ctx, "inventory.stock.create", w.branchId));
  if (mine.length === 0) {
    return (
      <Notice href="/warehouses" label="Warehouses">
        There is no warehouse at your branches to receive goods into yet.
      </Notice>
    );
  }
  if (suppliers.length === 0) {
    return (
      <Notice href="/suppliers/new" label="Add supplier">
        Add the supplier first; then receive their goods.
      </Notice>
    );
  }
  if (items.length === 0) {
    return (
      <Notice href="/products" label="Products">
        Add your products to the catalogue first; then receive them.
      </Notice>
    );
  }
  const severalBranches = new Set(mine.map((w) => w.branchId)).size > 1;
  return (
    <GoodsReceiptForm
      source={{
        kind: "direct",
        suppliers: suppliers.map((s) => ({ id: s.id, label: s.name })),
        warehouses: mine.map((w) => ({
          id: w.id,
          label: severalBranches && w.branchName ? `${w.branchName} › ${w.name}` : w.name,
        })),
      }}
      items={items.map((i) => ({
        variantId: i.variantId,
        label: i.variantLabel ? `${i.productName} · ${i.variantLabel}` : i.productName,
        detail: [i.sku, i.brand, i.unit].filter(Boolean).join(" · "),
        barcode: i.barcode,
        unit: i.unit,
        defaultCost: i.purchasePrice,
      }))}
      initialLines={[]}
      today={todayIn(timeZone)}
      currency={currency}
      currencySymbol={currencySymbol(currency)}
    />
  );
}

async function NewReceipt({
  searchParams,
}: {
  searchParams: PageProps<"/goods-receipts/new">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/goods-receipts/new");
  const unavailable = inventoryUnavailable(ctx, "inventory.stock.create");
  if (unavailable || ctx.tenant.status !== "active") {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable ?? "You can't receive goods for this business."}
      </p>
    );
  }
  const wanted = (await searchParams).purchaseOrderId;
  if (typeof wanted === "string" && z.uuid().safeParse(wanted).success) {
    return <AgainstOrder orderId={wanted} />;
  }
  return <Direct />;
}

export default function NewGoodsReceiptPage(props: PageProps<"/goods-receipts/new">) {
  return (
    <PageContainer>
      <PageHeader
        title="Receive goods"
        description="The goods go into stock as soon as you save. A receipt can't be changed afterwards."
        breadcrumbs={[{ label: "Goods received", href: "/goods-receipts" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewReceipt searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
