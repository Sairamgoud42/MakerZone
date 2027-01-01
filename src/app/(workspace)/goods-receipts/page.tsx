import { PackageCheck, Plus } from "lucide-react";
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
import { listGoodsReceiptsQuerySchema, type ListGoodsReceiptsQuery } from "@/modules/inventory";
import { listGoodsReceipts, type GoodsReceiptSummary } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { formatDate } from "../purchase-orders/status";
import { inventoryUnavailable } from "../stock/_lib/access";

export const metadata: Metadata = { title: "Goods received" };

function pageHref(query: ListGoodsReceiptsQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.purchaseOrderId) params.set("purchaseOrderId", query.purchaseOrderId);
  if (query.supplierId) params.set("supplierId", query.supplierId);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/goods-receipts?${search}` : "/goods-receipts";
}

function ReceiptRow({ receipt, currency }: { receipt: GoodsReceiptSummary; currency: string }) {
  const where = [receipt.branchName, receipt.warehouseName].filter(Boolean).join(" › ");
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-48 flex-col">
        <Link href={`/goods-receipts/${receipt.id}`} className="font-medium hover:underline">
          {receipt.grnNumber}
        </Link>
        <span className="truncate text-sm text-muted-foreground">
          {[
            receipt.supplierName,
            receipt.poNumber
              ? `for ${receipt.poNumber}`
              : receipt.purchaseOrderId
                ? null
                : "direct",
            where,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <div className="flex flex-col items-end text-sm">
        <span className="font-medium tabular-nums">{formatMoney(receipt.subtotal, currency)}</span>
        <span className="text-muted-foreground">
          {formatDate(receipt.receivedDate)}
          {receipt.supplierRef ? ` · ${receipt.supplierRef}` : ""}
        </span>
      </div>
    </li>
  );
}

async function ReceiptActions() {
  const ctx = await requireWorkspacePage("/goods-receipts");
  if (inventoryUnavailable(ctx, "inventory.stock.create") || ctx.tenant.status !== "active") {
    return null;
  }
  return (
    <Button asChild size="sm">
      <Link href="/goods-receipts/new">
        <Plus aria-hidden />
        Receive without an order
      </Link>
    </Button>
  );
}

const text = (v: string | string[] | undefined) =>
  typeof v === "string" && v.trim() ? v : undefined;

async function Receipts({
  searchParams,
}: {
  searchParams: PageProps<"/goods-receipts">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/goods-receipts");
  const unavailable = inventoryUnavailable(ctx, "inventory.stock.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listGoodsReceiptsQuerySchema.safeParse({
    q: text(params.q),
    purchaseOrderId: text(params.purchaseOrderId),
    supplierId: text(params.supplierId),
    page: text(params.page),
  });
  const query = parsed.success ? parsed.data : listGoodsReceiptsQuerySchema.parse({});
  const [result, currency] = await Promise.all([
    listGoodsReceipts(ctx.client, ctx.tenant.id, query),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const filtered = Boolean(query.q || query.purchaseOrderId || query.supplierId);

  return (
    <div className="flex flex-col gap-4">
      <form
        action="/goods-receipts"
        role="search"
        className="flex w-full max-w-2xl flex-wrap gap-2"
      >
        <div className="min-w-48 flex-1">
          <SearchInput
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Receipt number or supplier's challan no."
            aria-label="Find a goods receipt"
          />
        </div>
        {query.purchaseOrderId && (
          <input type="hidden" name="purchaseOrderId" value={query.purchaseOrderId} />
        )}
        {query.supplierId && <input type="hidden" name="supplierId" value={query.supplierId} />}
        <Button type="submit" variant="outline">
          Search
        </Button>
        {filtered && (
          <Button asChild variant="ghost">
            <Link href="/goods-receipts">Show all</Link>
          </Button>
        )}
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={PackageCheck}>
          {filtered
            ? "No goods receipt matches."
            : "Nothing received yet. Receive goods against an approved purchase order, or without one."}
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {result.items.map((r) => (
            <ReceiptRow key={r.id} receipt={r} currency={currency} />
          ))}
        </ul>
      )}

      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => pageHref(query, page)}
        total={`${result.total.toLocaleString("en-IN")} goods receipts`}
      />
    </div>
  );
}

export default function GoodsReceiptsPage(props: PageProps<"/goods-receipts">) {
  return (
    <PageContainer>
      <PageHeader
        title="Goods received"
        description="Each receipt moves its goods into stock at once."
        actions={
          <Suspense>
            <ReceiptActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Receipts searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
