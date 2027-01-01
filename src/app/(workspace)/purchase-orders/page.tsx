import { ClipboardList, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/modules/core";
import { getBusinessCurrency } from "@/modules/core/server";
import {
  PURCHASE_ORDER_STATUSES,
  PURCHASE_ORDER_STATUS_LABELS,
  listPurchaseOrdersQuerySchema,
  type ListPurchaseOrdersQuery,
} from "@/modules/inventory";
import { listPurchaseOrders, type PurchaseOrderSummary } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { inventoryUnavailable } from "../stock/_lib/access";
import { StatusBadge, formatDate } from "./status";

export const metadata: Metadata = { title: "Purchase orders" };

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  ...PURCHASE_ORDER_STATUSES.map((s) => ({ value: s, label: PURCHASE_ORDER_STATUS_LABELS[s] })),
  { value: "all", label: "All" },
];

function pageHref(query: ListPurchaseOrdersQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status !== "open") params.set("status", query.status);
  if (query.supplierId) params.set("supplierId", query.supplierId);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/purchase-orders?${search}` : "/purchase-orders";
}

function OrderRow({ order, currency }: { order: PurchaseOrderSummary; currency: string }) {
  const where = [order.branchName, order.warehouseName].filter(Boolean).join(" › ");
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-48 flex-col">
        <span className="flex items-center gap-2">
          <Link href={`/purchase-orders/${order.id}`} className="font-medium hover:underline">
            {order.poNumber}
          </Link>
          <StatusBadge status={order.status} />
        </span>
        <span className="truncate text-sm text-muted-foreground">
          {[order.supplierName ?? "Removed supplier", where].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className="flex flex-col items-end text-sm">
        <span className="font-medium tabular-nums">{formatMoney(order.total, currency)}</span>
        <span className="text-muted-foreground">
          {formatDate(order.orderDate)}
          {order.expectedDate ? ` · due ${formatDate(order.expectedDate)}` : ""}
        </span>
      </div>
    </li>
  );
}

async function OrderActions() {
  const ctx = await requireWorkspacePage("/purchase-orders");
  if (
    inventoryUnavailable(ctx, "inventory.purchase_order.create") ||
    ctx.tenant.status !== "active"
  ) {
    return null;
  }
  return (
    <Button asChild size="sm">
      <Link href="/purchase-orders/new">
        <Plus aria-hidden />
        New purchase order
      </Link>
    </Button>
  );
}

const text = (v: string | string[] | undefined) =>
  typeof v === "string" && v.trim() ? v : undefined;

async function Orders({
  searchParams,
}: {
  searchParams: PageProps<"/purchase-orders">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/purchase-orders");
  const unavailable = inventoryUnavailable(ctx, "inventory.purchase_order.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listPurchaseOrdersQuerySchema.safeParse({
    q: text(params.q),
    status: text(params.status),
    supplierId: text(params.supplierId),
    page: text(params.page),
  });
  const query = parsed.success ? parsed.data : listPurchaseOrdersQuerySchema.parse({});
  const [result, currency] = await Promise.all([
    listPurchaseOrders(ctx.client, ctx.tenant.id, query),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canCreate = ctx.permissions.has("inventory.purchase_order.create");

  return (
    <div className="flex flex-col gap-4">
      <form
        action="/purchase-orders"
        role="search"
        className="flex w-full max-w-2xl flex-wrap gap-2"
      >
        <div className="min-w-48 flex-1">
          <SearchInput
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Purchase order number"
            aria-label="Find a purchase order"
          />
        </div>
        {query.supplierId && <input type="hidden" name="supplierId" value={query.supplierId} />}
        <select
          name="status"
          defaultValue={query.status}
          aria-label="Show"
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={ClipboardList}>
          {query.q || query.status !== "open" || query.supplierId
            ? "No purchase order matches."
            : canCreate
              ? "No open purchase orders. Order stock from a supplier; approve it, then receive the goods against it."
              : "No open purchase orders."}
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {result.items.map((o) => (
            <OrderRow key={o.id} order={o} currency={currency} />
          ))}
        </ul>
      )}

      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => pageHref(query, page)}
        total={`${result.total.toLocaleString("en-IN")} purchase orders`}
      />
    </div>
  );
}

export default function PurchaseOrdersPage(props: PageProps<"/purchase-orders">) {
  return (
    <PageContainer>
      <PageHeader
        title="Purchase orders"
        actions={
          <Suspense>
            <OrderActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Orders searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
